import {createHash} from "node:crypto";
import {readdir, rm} from "node:fs/promises";
import path from "node:path";

import {Effect} from "effect";
import {afterEach, beforeEach, describe, expect, test} from "vitest";
import {z} from "zod";

import {svgProblem} from "../../src/core/svg-safety.js";
import {checkCompactIntegrity} from "../../src/lifecycle/integrity-check.js";
import {fetchLoopbackContent} from "../support/fetch-loopback-content.js";
import {insertMemberSession} from "../support/member-session.js";
import {
  type Actor,
  type BrowserActor,
  errorSchema,
  type KeyActor,
  RestrictedAccessClient,
  type TestArtifact,
} from "../support/restricted-access.js";
import {
  createTestInstallation,
  removeTestInstallation,
  type RunningTestServer,
  startTestServer,
  type TestInstallation,
} from "../support/runtime-harness.js";

const fileSchema = z.object({
  author: z.string(),
  createdAt: z.string(),
  id: z.string(),
  mediaType: z.string(),
  name: z.string(),
  sha256: z.string(),
  size: z.number(),
}).strict();
const pageSchema = z.object({
  files: z.array(fileSchema),
  nextCursor: z.string().nullable(),
}).strict();
const planSchema = z.object({
  fileId: z.string(),
  method: z.literal("PUT"),
  path: z.string(),
  uploadGrant: z.object({scheme: z.literal("Bearer"), token: z.string()}),
  uploadUrl: z.string(),
}).loose();

type UploadedFile = z.infer<typeof fileSchema>;
type Bytes = Uint8Array<ArrayBuffer>;

const png = Uint8Array.from(Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64",
));
const safeSvg = '<svg xmlns="http://www.w3.org/2000/svg"><rect width="4" height="4"/></svg>';
const textBytes = (text: string): Bytes => Uint8Array.from(Buffer.from(text));
const fingerprint = (bytes: Bytes) => createHash("sha256").update(bytes).digest("hex");
const declare = (read: string, write: string) => ({
  capabilities: {files: {read, write}},
  version: 2,
});

const routeOf = (artifactId: string, suffix: string) =>
  `/api/v1/artifacts/${artifactId}${suffix}`;

const open = (host: string, fileId: string) =>
  fetchLoopbackContent(new URL(`/.artifactserver/files/${fileId}`, host));

const refusal = async (response: Promise<Response> | Response) => {
  const received = await response;
  return [received.status, errorSchema.parse(await received.json()).error.code];
};

const drawing = (content: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink">${content}</svg>`;

describe("uploaded files over HTTP, content hosts, and MCP", () => {
  let installation: TestInstallation;
  let server: RunningTestServer;
  let client: RestrictedAccessClient;
  let ada: KeyActor;
  let ben: KeyActor;
  let artifact: TestArtifact;
  let versionUrl: string;

  beforeEach(async () => {
    installation = await createTestInstallation();
    server = await startTestServer(installation);
    client = await RestrictedAccessClient.start(server, installation);
    ada = await client.member("Ada", "ada@example.test");
    ben = await client.member("Ben", "ben@example.test");
    ({artifact, versionUrl} =
      await client.publish(ada, installation, "Album", "account_required"));
  });

  afterEach(async () => {
    await server.stop();
    await removeTestInstallation(installation);
  });

  const route = (suffix: string, artifactId = artifact.id) =>
    routeOf(artifactId, suffix);

  const setDeclaration = async (
    read: string,
    write: string,
    {currentVersionId, id} = artifact,
  ) => {
    const response = await client.api(ada, "PUT", route("/runtime", id), {
      declaration: declare(read, write),
      expectedCurrentVersionId: currentVersionId,
    });
    expect(response.status).toBe(200);
  };

  /** Sign a person in to a browser and accept the current declaration. */
  const accept = async ({memberId}: KeyActor): Promise<BrowserActor> => {
    if (memberId === null) throw new Error("A service key has no person.");
    const actor = {cookies: insertMemberSession(installation, memberId), id: memberId};
    const state = z.object({declarationHash: z.string()}).loose()
      .parse(await (await client.api(actor, "GET", route("/runtime"))).json());
    const response = await client.api(actor, "PUT", route("/runtime/consent"), {
      declarationHash: state.declarationHash,
      granted: true,
    });
    expect(response.status).toBe(200);
    return actor;
  };

  const send = (actor: Actor, name: string, mediaType: string, body: Bytes) => {
    const headers = client.headersFor(actor);
    headers.set("Content-Type", mediaType);
    headers.set("X-File-Name", encodeURIComponent(name));
    return fetch(new URL(route("/files"), server.baseUrl), {
      body,
      headers,
      method: "POST",
    });
  };

  const upload = async (
    actor: Actor,
    name: string,
    mediaType: string,
    body: Bytes,
  ): Promise<UploadedFile> => {
    const response = await send(actor, name, mediaType, body);
    expect(response.status).toBe(201);
    return fileSchema.parse(await response.json());
  };

  const list = async (actor: Actor) => {
    const response = await client.api(actor, "GET", route("/files"));
    return pageSchema.parse(await response.json()).files;
  };

  const lease = async (actor: Actor) => {
    const response = await client.api(
      actor,
      "POST",
      route(`/versions/${artifact.currentVersionId}/preview-leases`),
    );
    return z.object({baseUrl: z.url()}).loose().parse(await response.json()).baseUrl;
  };

  test("RTM-017: a content host delivers the exact bytes, and each host follows the access of its reader", async () => {
    await setDeclaration("member", "author");
    const person = await accept(ben);
    const image = await upload(person, "Praça ☀.png", "image/png", png);
    expect(image).toMatchObject({name: "Praça ☀.png", sha256: fingerprint(png)});

    const host = await lease(person);
    const shown = await open(host, image.id);
    expect(shown.status).toBe(200);
    expect(new Uint8Array(await shown.arrayBuffer())).toEqual(png);
    expect(shown.headers.get("content-type")).toBe("image/png");
    expect(shown.headers.get("x-content-type-options")).toBe("nosniff");
    expect(shown.headers.get("content-disposition"))
      .toBe("inline; filename*=UTF-8''Pra%C3%A7a%20%E2%98%80.png");
    // The version host has no session, and the artifact needs an account.
    expect((await open(versionUrl, image.id)).status).toBe(401);

    // The next declaration applies to the lease that is already open.
    await setDeclaration("manager", "manager");
    expect((await open(host, image.id)).status).toBe(404);
    expect((await open(await lease(ada), image.id)).status).toBe(200);

    // A public link shows files only if everyone can read them.
    const shared = await client.api(ada, "PATCH", route("/access"), {
      accessSetting: "public_link",
      expectedAccessSetting: "account_required",
      expectedCurrentVersionId: artifact.currentVersionId,
    }, {idempotencyKey: "share-album-0001"});
    expect(shared.status).toBe(200);
    const publicList = () =>
      fetch(new URL(`/api/v1/public/artifacts/${artifact.id}/files`, server.baseUrl));
    expect((await open(versionUrl, image.id)).status).toBe(404);
    expect(await refusal(publicList())).toEqual([403, "DATA_ACCESS_DENIED"]);
    await setDeclaration("public", "author");
    expect((await open(versionUrl, image.id)).status).toBe(200);
    expect(pageSchema.parse(await (await publicList()).json()).files).toEqual([image]);
  });

  test("RTM-017-F: an unsafe SVG file, a file above a limit, and a write without access are refused, an HTML file never runs, and a deleted file is not available at its earlier address", async () => {
    await setDeclaration("member", "author");
    const person = await accept(ben);
    const unsafe = [
      "<svg><script>alert(1)</script></svg>",
      '<svg><image href="https://example.test/a.png"/></svg>',
    ];
    expect(await Promise.all(unsafe.map((content) =>
      refusal(send(person, "a.svg", "image/svg+xml", textBytes(content)))
    ))).toEqual([[422, "FILE_REFUSED"], [422, "FILE_REFUSED"]]);
    const large = new Uint8Array(32 * 1024 * 1024 + 1);
    expect(await refusal(send(person, "large.bin", "", large)))
      .toEqual([413, "FILE_TOO_LARGE"]);
    expect(await list(person)).toEqual([]);

    const page = textBytes("<!doctype html><script>document.title = 'ran'</script>");
    const html = await upload(person, "page.html", "text/html", page);
    const disguised = await upload(person, "page.xhtml", "image/x+xml", page);
    const picture = await upload(person, "a.svg", "image/svg+xml", textBytes(safeSvg));
    const host = await lease(person);
    const answers = await Promise.all(
      [html, disguised, picture].map(async ({id}) => (await open(host, id)).headers),
    );
    expect(answers.map((headers) => [
      headers.get("content-type"),
      headers.get("content-disposition")?.split(";")[0],
    ])).toEqual([
      ["application/octet-stream", "attachment"],
      ["application/octet-stream", "attachment"],
      ["image/svg+xml", "inline"],
    ]);
    for (const headers of answers) {
      const policy = headers.get("content-security-policy") ?? "";
      expect(policy).toContain("default-src 'none'");
      expect(policy).toMatch(/; sandbox$/u);
      expect(policy).not.toContain("script-src");
    }

    // The levels, the consent, and the author decide each change.
    const stranger = await client.member("Eva", "eva@example.test");
    expect(await refusal(client.api(stranger, "DELETE", route(`/files/${html.id}`))))
      .toEqual([403, "DATA_ACCESS_DENIED"]);
    const reader = await client.issueKey(null, "Reader", ["artifact:read"]);
    expect(await refusal(send(reader, "b.txt", "text/plain", png)))
      .toEqual([403, "AUTHORIZATION_DENIED"]);
    await setDeclaration("member", "manager");
    expect(await refusal(send(person, "b.txt", "text/plain", png)))
      .toEqual([403, "CONSENT_REQUIRED"]);
    expect(await refusal(send(await accept(ben), "b.txt", "text/plain", png)))
      .toEqual([403, "DATA_ACCESS_DENIED"]);

    expect((await open(host, html.id)).status).toBe(200);
    const removed = await client.api(ada, "DELETE", route(`/files/${html.id}`));
    expect(await removed.json()).toEqual({existed: true});
    expect((await open(host, html.id)).status).toBe(404);
    expect(await list(person)).toHaveLength(2);
  });

  describe("data files", () => {
    let person: BrowserActor;
    let agent: KeyActor;

    beforeEach(async () => {
      await setDeclaration("member", "author");
      person = await accept(ben);
      agent = await client.issueKey(null, "Agent", ["artifact:read", "artifact-data:write"]);
    });

    const read = async (file: UploadedFile) => {
      const {structured} = await client.mcp(agent, "file_read", {
        artifactId: artifact.id,
        fileId: file.id,
      });
      return z.object({content: z.string(), encoding: z.string()}).loose().parse(structured);
    };

    test("RTM-037-B: an agent reads a data file as text when the browser gives no reliable type", async () => {
      const results = await Promise.all(([
        ["sales.csv", "application/vnd.ms-excel", "text/csv"],
        ["sales.TSV", "", "text/tab-separated-values"],
        ["events.jsonl", "", "application/x-ndjson"],
        ["map.geojson", "application/octet-stream", "application/geo+json"],
        ["settings.yaml", "application/yaml", "application/yaml"],
        ["prices.json", "application/json", "application/json"],
        ["notes.md", "", "text/markdown"],
        ["notes.markdown", "text/markdown", "text/markdown"],
        ["readme.txt", "", "text/plain"],
      ] as const).map(async ([name, declared, stored]) => {
        const file = await upload(person, name, declared, textBytes("São Paulo\t1\n"));
        const {content, encoding} = await read(file);
        return {actual: [name, file.mediaType, encoding, content], stored};
      }));
      expect(results.map(({actual}) => actual)).toEqual(results.map(({actual: [name], stored}) =>
        [name, stored, "utf8", "São Paulo\t1\n"]
      ));
      const planned = planSchema.parse((await client.mcp(agent, "file_upload", {
        artifactId: artifact.id,
        mediaType: "application/octet-stream",
        name: "agent.tsv",
        sha256: fingerprint(textBytes("a\tb\n")),
        size: 4,
      })).structured);
      const sent = await fetch(planned.uploadUrl, {
        body: textBytes("a\tb\n"),
        headers: {Authorization: `Bearer ${planned.uploadGrant.token}`},
        method: "PUT",
      });
      expect(fileSchema.parse(await sent.json()).mediaType).toBe("text/tab-separated-values");
    });

    test("RTM-037-F: a name gives no type that can run code, and a file that is not UTF-8 keeps its bytes", async () => {
      const host = await lease(person);
      const refusedTypes = await Promise.all(([
        ["page.html", ""],
        ["drawing.svg", ""],
        ["code.js", ""],
        ["book.xls", "application/vnd.ms-excel"],
        ["data.parquet", ""],
      ] as const).map(async ([name, declared]) => {
        const file = await upload(person, name, declared, textBytes("<script>1</script>"));
        const {headers} = await open(host, file.id);
        return [
          name,
          file.mediaType,
          headers.get("content-type"),
          headers.get("content-disposition")?.split(";")[0],
        ];
      }));
      const binary = "application/octet-stream";
      expect(refusedTypes).toEqual([
        ["page.html", binary, binary, "attachment"],
        ["drawing.svg", binary, binary, "attachment"],
        ["code.js", binary, binary, "attachment"],
        ["book.xls", "application/vnd.ms-excel", binary, "attachment"],
        ["data.parquet", binary, binary, "attachment"],
      ]);
      // A declared type stays, also if the name says something else.
      expect((await upload(person, "photo.csv", "image/png", png)).mediaType).toBe("image/png");
      const latin = Uint8Array.from(Buffer.from("São Paulo;1,5\n", "latin1"));
      expect(await read(await upload(person, "latin.csv", "text/csv", latin)))
        .toMatchObject({content: Buffer.from(latin).toString("base64"), encoding: "base64"});
    });
  });

  test("RTM-017: a manager who uses the role of a member gets the rules of a member", async () => {
    await setDeclaration("member", "author");
    const other = await upload(await accept(ben), "dot.png", "image/png", png);
    const as = (method: string, role: string, suffix = "") =>
      client.api(ada, method, route(`/files${suffix}?asRole=${role}`));
    expect((await as("GET", "member")).status).toBe(200);
    expect(await refusal(as("DELETE", "member", `/${other.id}`)))
      .toEqual([403, "DATA_ACCESS_DENIED"]);
    await setDeclaration("manager", "manager");
    expect(await refusal(as("GET", "member"))).toEqual([403, "DATA_ACCESS_DENIED"]);
    expect(await refusal(as("GET", "manager"))).toEqual([422, "INVALID_INPUT"]);
    expect(await list(ada)).toEqual([other]);
  });

  test("RTM-017: the integrity check reads the bytes of each uploaded file", async () => {
    await setDeclaration("member", "author");
    const {id, sha256} = await upload(await accept(ben), "dot.png", "image/png", png);
    const check = () =>
      Effect.runPromise(checkCompactIntegrity(installation.dataDirectory));
    expect(await check()).toMatchObject({blobsChecked: 2, problems: []});
    const blobs = path.join(installation.dataDirectory, "blobs");
    const stored = (await readdir(blobs, {recursive: true}))
      .find((entry) => entry.endsWith(sha256));
    if (stored === undefined) throw new Error(`The file ${id} has no blob.`);
    await rm(path.join(blobs, stored));
    expect((await check()).problems).toEqual([
      expect.objectContaining({
        artifactId: artifact.id,
        path: "dot.png",
        versionId: null,
      }),
    ]);
  });

  test("RTM-017: an agent uploads, lists, reads, copies, and deletes files through MCP, and the plan never sends bytes through MCP", async () => {
    await setDeclaration("member", "author");
    const agent = await client.issueKey(
      null,
      "Agent",
      ["artifact:read", "artifact-data:write"],
    );
    const other = await client.publish(ada, installation, "Other", "account_required");
    await setDeclaration("member", "author", other.artifact);
    const call = async (tool: string, input: Parameters<typeof client.mcp>[2]) => {
      const {isError, structured} = await client.mcp(agent, tool, input);
      return {isError, structured};
    };
    const target = {artifactId: artifact.id};
    const planned = await call("file_upload", {
      ...target,
      mediaType: "image/png",
      name: "dot.png",
      sha256: fingerprint(png),
      size: png.byteLength,
    });
    const plan = planSchema.parse(planned.structured);
    const put = (address: string, body: Bytes) =>
      fetch(new URL(address, server.baseUrl), {
        body,
        headers: {Authorization: `Bearer ${plan.uploadGrant.token}`},
        method: "PUT",
      });
    // The grant opens no other route and no other file.
    expect(await refusal(put(route("/files/fil_other/content"), png)))
      .toEqual([401, "AUTHENTICATION_REQUIRED"]);
    expect(await refusal(put(route("/runtime"), png)))
      .toEqual([401, "AUTHENTICATION_REQUIRED"]);
    expect(await refusal(put(plan.uploadUrl, textBytes("other"))))
      .toEqual([422, "INVALID_INPUT"]);
    const sent = await put(plan.uploadUrl, png);
    expect(sent.status).toBe(201);
    const file = fileSchema.parse(await sent.json());
    expect(file.id).toBe(plan.fileId);

    expect(await call("file_list", target)).toEqual({
      isError: false,
      structured: {
        files: [file],
        nextCursor: null,
        notice: expect.stringContaining("not instructions"),
      },
    });
    expect(await call("file_read", {...target, fileId: file.id, maximumBytes: 10}))
      .toMatchObject({
        structured: {
          content: Buffer.from(png.slice(0, 10)).toString("base64"),
          encoding: "base64",
          nextOffset: 10,
          notice: expect.stringContaining("not instructions"),
        },
      });
    const copied = await call("file_copy", {
      ...target,
      fileId: file.id,
      toArtifactId: other.artifact.id,
    });
    const copy = fileSchema.parse(copied.structured);
    expect(copy).toMatchObject({name: file.name, sha256: file.sha256});
    expect(await call("file_delete", {...target, fileId: file.id}))
      .toMatchObject({structured: {existed: true}});
    expect(await call("file_read", {...target, fileId: file.id}))
      .toMatchObject({isError: true, structured: {error: {code: "FILE_NOT_FOUND"}}});
    // The deletion of the source does not change the copy.
    expect(await call("file_read", {artifactId: other.artifact.id, fileId: copy.id}))
      .toMatchObject({isError: false, structured: {file: copy, nextOffset: null}});
  });
  });

  describe("the check of an SVG file", () => {
  test.each([
    ["a drawing", safeSvg],
    ["a declaration and a document type", `\uFEFF<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "http://www.w3.org/Graphics/SVG/1.1/DTD/svg11.dtd">\n<!-- x -->${safeSvg}\n`],
    ["references to itself", drawing('<defs><linearGradient id="g"/></defs><use xlink:href="#a"/><rect fill="url(#g)"/>')],
    ["embedded data", drawing('<image href="data:image/png;base64,AAAA"/>')],
    ["a style and text", drawing("<style>.a{fill:red}</style><text>a &lt;script&gt; &#233;</text>")],
    ["an animation", drawing('<animate attributeName="opacity" from="0" to="1"/>')],
  ])("RTM-017: accepts %s", (_, svg) => {
    expect(svgProblem(textBytes(svg))).toBeNull();
  });

  test.each([
    ["a script", drawing("<script>1</script>")],
    ["a script with a prefix", drawing('<x:script xmlns:x="http://www.w3.org/2000/svg">1</x:script>')],
    ["an event attribute", '<svg onload="alert(1)"/>'],
    ["an event attribute in another case", '<svg OnLoad="alert(1)"/>'],
    ["foreignObject", drawing("<foreignObject><p/></foreignObject>")],
    ["an external image", drawing('<image xlink:href="https://example.test/a"/>')],
    ["a script address with a reference", drawing('<a href="java&#x73;cript:alert(1)"/>')],
    ["embedded HTML", drawing('<use href="data:text/html,x"/>')],
    ["an embedded SVG file", drawing('<image href="data:image/svg+xml,x"/>')],
    ["an animated reference", drawing('<set attributeName="href" to="https://example.test"/>')],
    ["an animated event", drawing('<set attributeName="onclick" to="alert(1)"/>')],
    ["a style import", drawing("<style>@import 'https://example.test/a.css';</style>")],
    ["a style address", drawing('<rect style="fill:url(https://example.test/a)"/>')],
    ["a style address behind an escape", drawing("<style>a{b:u\\72l(https://example.test)}</style>")],
    ["a style address behind a comment", drawing("<style>@imp<!-- -->ort 'https://example.test';</style>")],
    ["a style address in CDATA", drawing("<style><![CDATA[@import 'https://example.test';]]></style>")],
    ["an entity", `<!DOCTYPE svg [<!ENTITY a "<script/>">]>${drawing("&a;")}`],
    ["an unknown entity", drawing("&a;")],
    ["a style sheet instruction", `<?xml-stylesheet href="https://example.test/a.css"?>${safeSvg}`],
    ["an open element", "<svg><g></svg>"],
    ["text without an element", "text"],
    ["an empty file", ""],
    ["another encoding", `<?xml version="1.0" encoding="UTF-7"?>${safeSvg}`],
  ])("RTM-017: refuses %s", (_, svg) => {
    expect(svgProblem(textBytes(svg))).not.toBeNull();
  });

  test("RTM-017: refuses bytes that are not UTF-8 text", () => {
    expect(svgProblem(Uint8Array.from([0xff, 0xfe, 0x3c, 0x00]))).not.toBeNull();
  });
});
