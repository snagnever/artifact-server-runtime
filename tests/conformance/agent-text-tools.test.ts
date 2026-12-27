import {createHash} from "node:crypto";
import {readdir, readFile} from "node:fs/promises";
import path from "node:path";

import {afterEach, beforeEach, describe, expect, test, vi} from "vitest";
import {z} from "zod";

import {fetchLoopbackContent} from "../support/fetch-loopback-content.js";
import {
  commitStagedUpload,
  createStagedUpload,
  type TestSiteFile,
  uploadEveryStagedFile,
} from "../support/publishing.js";
import {
  errorSchema,
  type KeyActor,
  RestrictedAccessClient,
  type RequestBody,
  unknownArtifactId,
} from "../support/restricted-access.js";
import {
  createTestInstallation,
  removeTestInstallation,
  type RunningTestServer,
  startTestServer,
  type TestInstallation,
} from "../support/runtime-harness.js";

const mebibyte = 1_024 * 1_024;
const publishedSchema = z.object({
  artifact: z.object({
    accessSetting: z.string(),
    currentVersionId: z.string(),
    id: z.string(),
    name: z.string(),
    reviewMode: z.string(),
    tags: z.array(z.string()),
  }).loose(),
  links: z.object({artifact: z.url(), review: z.url(), version: z.url()}).strict(),
  nextStep: z.string().optional(),
  replayed: z.boolean(),
  version: z.object({
    contentToken: z.string(),
    entryPath: z.string(),
    id: z.string(),
    manifestDigest: z.string(),
    number: z.number(),
    routingMode: z.string(),
  }).loose(),
}).strict();
type Published = z.infer<typeof publishedSchema>;
const artifactStateSchema = z.object({
  current: z.object({
    manifest: z.object({
      entries: z.array(z.object({
        mediaType: z.string(),
        path: z.string(),
        sha256: z.string(),
        size: z.number(),
      }).loose()),
    }).loose(),
    version: z.object({id: z.string()}).loose(),
  }).loose(),
}).loose();
const versionListSchema = z.object({versions: z.array(z.unknown())}).loose();

const html = "text/html; charset=utf-8";
const bytesOf = (text: string) => new TextEncoder().encode(text);
const digestOf = (bytes: Uint8Array) =>
  createHash("sha256").update(bytes).digest("hex");

/** Read one published file of a public artifact with its exact bytes. */
const contentOf = async (published: Published, file: string) =>
  new Uint8Array(await (await fetchLoopbackContent(
    new URL(file, published.links.version),
  )).arrayBuffer());

/** One edit of one passage, as the fields of an edit call. */
const replace = (oldText: string, newText = "new") => ({edits: [{newText, oldText}]});

describe("agent text tools", () => {
  let installation: TestInstallation;
  let server: RunningTestServer;
  let client: RestrictedAccessClient;
  let agent: KeyActor;
  let output: string;

  beforeEach(async () => {
    output = "";
    vi.spyOn(console, "log").mockImplementation((line: string) => {
      output += line;
    });
    installation = await createTestInstallation();
    server = await startTestServer(installation, {
      completedRequestLogSampleRate: 1,
      observability: true,
    });
    client = await RestrictedAccessClient.start(server, installation);
    agent = await client.issueKey(null, "Publishing agent");
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await server.stop();
    await removeTestInstallation(installation);
  });

  const publish = async (
    tool: "artifact_edit_text" | "artifact_publish_text",
    input: RequestBody,
  ): Promise<Published> => {
    const {isError, structured} = await client.mcp(agent, tool, {
      idempotencyKey: crypto.randomUUID(),
      ...input,
    });
    expect({isError, structured}).toMatchObject({isError: false});
    return publishedSchema.parse(structured);
  };

  const refusal = async (
    tool: "artifact_edit_text" | "artifact_publish_text",
    input: RequestBody,
    actor = agent,
  ) => {
    const {isError, structured} = await client.mcp(actor, tool, {
      idempotencyKey: crypto.randomUUID(),
      ...input,
    });
    expect(isError).toBe(true);
    return errorSchema.parse(structured).error;
  };

  /** The code of a refusal, or SCHEMA when the tool schema refused the input. */
  const refusalCode = async (
    tool: "artifact_edit_text" | "artifact_publish_text",
    input: RequestBody,
    actor = agent,
  ) => {
    const {isError, structured} = await client.mcp(actor, tool, {
      idempotencyKey: crypto.randomUUID(),
      ...input,
    });
    expect(isError).toBe(true);
    const parsed = errorSchema.safeParse(structured);
    return parsed.success ? parsed.data.error.code : "SCHEMA";
  };

  /** Publish the same kind of version through the upload plan. */
  const upload = async (
    files: readonly TestSiteFile[],
    target: Parameters<typeof commitStagedUpload>[3],
    entryPath = "index.html",
  ) => {
    const plan = await createStagedUpload(server, installation, entryPath, files);
    await uploadEveryStagedFile(installation, plan.body, files);
    return (await commitStagedUpload(
      installation,
      plan.body,
      crypto.randomUUID(),
      target,
    )).body;
  };

  const stateOf = async (artifactId: string) =>
    artifactStateSchema.parse(
      (await client.mcp(agent, "artifact_get", {artifactId})).structured,
    ).current;

  const pathsOf = async (artifactId: string) =>
    (await stateOf(artifactId)).manifest.entries.map((entry) => entry.path);

  const versionCount = async (artifactId: string) =>
    versionListSchema.parse(
      (await client.mcp(agent, "artifact_version_list", {artifactId})).structured,
    ).versions.length;

  const makePublic = async (published: Published) => {
    const {isError} = await client.mcp(agent, "artifact_set_visibility", {
      accessSetting: "public_link",
      artifactId: published.artifact.id,
      expectedCurrentVersionId: published.version.id,
      idempotencyKey: crypto.randomUUID(),
    });
    expect(isError).toBe(false);
  };

  /** Whether the database files of the installation contain the text. */
  const databaseContains = async (text: string) => {
    const names = (await readdir(installation.dataDirectory, {recursive: true}))
      .filter((name) => /\.(?:db|sqlite3?)(?:-wal)?$/u.test(name));
    expect(names.length).toBeGreaterThan(0);
    const files = await Promise.all(names.map((name) =>
      readFile(path.join(installation.dataDirectory, name))
    ));
    return files.some((bytes) => bytes.includes(text));
  };

  test("AGT-001-B: an agent creates an artifact and a new version from text in one call each, with the manifest of an equal upload and safe retries", async () => {
    const page = "<!doctype html><title>Olá</title><p>€ 😀</p>\r\n";
    const files: readonly TestSiteFile[] = [
      {bytes: bytesOf(page), mediaType: html, path: "index.html"},
      {
        bytes: bytesOf("body{color:red}"),
        mediaType: "text/css; charset=utf-8",
        path: "assets/site.css",
      },
    ];
    const creation = {
      files: [
        {path: "assets/site.css", text: "body{color:red}"},
        {path: "index.html", text: page},
      ],
      idempotencyKey: "text-create-artifact-1",
      name: "Text page",
      reviewMode: "interact",
      tags: ["demo"],
    };
    const created = await publish("artifact_publish_text", creation);
    expect(created).toMatchObject({
      artifact: {
        accessSetting: "account_required",
        name: "Text page",
        reviewMode: "interact",
        tags: ["demo"],
      },
      replayed: false,
      version: {entryPath: "index.html", number: 1, routingMode: "static"},
    });
    const uploaded = await upload(files, {
      accessSetting: "account_required",
      kind: "new_artifact",
      name: "Uploaded page",
    });
    expect(created.version.manifestDigest).toBe(uploaded.version.manifestDigest);
    await makePublic(created);
    expect(await contentOf(created, "index.html")).toEqual(bytesOf(page));

    // The new version replaces one file, adds one, and keeps the others. A
    // binary file from an upload stays, and its bytes never pass through MCP.
    const icon = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0, 255, 254]);
    const withIcon = await upload(
      [...files, {bytes: icon, mediaType: "image/png", path: "assets/icon.png"}],
      {
        artifactId: created.artifact.id,
        expectedCurrentVersionId: created.version.id,
        kind: "new_version",
      },
    );
    const change = {
      artifactId: created.artifact.id,
      expectedCurrentVersionId: withIcon.version.id,
      files: [
        {path: "index.html", text: "<!doctype html><p>Second</p>"},
        {mediaType: "text/markdown", path: "notes", text: ""},
      ],
      idempotencyKey: "text-new-version-0001",
    };
    const second = await publish("artifact_publish_text", change);
    expect(second).toMatchObject({
      artifact: {name: "Text page", reviewMode: "interact", tags: ["demo"]},
      version: {entryPath: "index.html", number: 3},
    });
    const {manifest} = await stateOf(created.artifact.id);
    expect(manifest.entries).toMatchObject([
      {path: "assets/icon.png", sha256: digestOf(icon), size: icon.byteLength},
      {path: "assets/site.css"},
      {path: "index.html", sha256: digestOf(bytesOf("<!doctype html><p>Second</p>"))},
      {mediaType: "text/markdown", path: "notes", size: 0},
    ]);
    expect(await contentOf(second, "assets/icon.png")).toEqual(icon);
    expect(await contentOf(second, "notes")).toEqual(new Uint8Array());

    // A deleted file leaves, and a complete replacement keeps nothing.
    const third = await publish("artifact_publish_text", {
      artifactId: created.artifact.id,
      expectedCurrentVersionId: second.version.id,
      files: [{path: "data.json", text: "{}"}],
      remove: ["notes", "assets/icon.png"],
    });
    expect(await pathsOf(created.artifact.id))
      .toEqual(["assets/site.css", "data.json", "index.html"]);
    await publish("artifact_publish_text", {
      artifactId: created.artifact.id,
      expectedCurrentVersionId: third.version.id,
      files: [{path: "only.html", text: "<p>Only</p>"}],
      keepOtherFiles: false,
    });
    expect(await pathsOf(created.artifact.id)).toEqual(["only.html"]);

    // Exact retries return the original results, also after later versions.
    for (const [input, original] of [[creation, created], [change, second]] as const) {
      // eslint-disable-next-line no-await-in-loop
      const retried = await publish("artifact_publish_text", input);
      expect(retried.replayed).toBe(true);
      expect(retried.version).toEqual(original.version);
    }
    expect(await versionCount(created.artifact.id)).toBe(5);
  });

  test("AGT-001-F: a refused text publication creates no version, and its text reaches no log or database record", async () => {
    const secret = "sentinel-text-7f3a91";
    const created = await publish("artifact_publish_text", {
      files: [{path: "index.html", text: `<p>${secret}</p>`}],
      idempotencyKey: "text-refusal-first-01",
      name: "Guarded",
    });
    const base = {
      artifactId: created.artifact.id,
      expectedCurrentVersionId: created.version.id,
    };
    const file = {path: "notes.txt", text: secret};

    const invalid: readonly (readonly [string, RequestBody])[] = [
      ["INVALID_INPUT", {...base, files: [{...file, text: "a".repeat(mebibyte + 1)}]}],
      // The limit counts UTF-8 bytes, not characters.
      ["INVALID_INPUT", {...base, files: [{...file, text: "€".repeat(mebibyte / 2)}]}],
      ["INVALID_INPUT", {
        ...base,
        files: [file, {path: "b.txt", text: "a".repeat(mebibyte)}],
      }],
      ["SCHEMA", {
        ...base,
        files: Array.from({length: 51}, (_, index) => ({...file, path: `${index}.txt`})),
      }],
      ["SCHEMA", {...base, files: []}],
      ["INVALID_INPUT", {...base, files: [{path: "logo.png", text: secret}]}],
      ["INVALID_INPUT", {...base, files: [{...file, mediaType: "application/octet-stream"}]}],
      ["INVALID_INPUT", {...base, files: [{...file, mediaType: "text/html; charset=latin1"}]}],
      ["INVALID_INPUT", {...base, files: [{...file, mediaType: "text/not valid"}]}],
      ["INVALID_INPUT", {...base, files: [{...file, text: `${secret}\ud800`}]}],
      ["SCHEMA", {...base, files: [{contentBase64: "c2VjcmV0", path: "a.txt"}]}],
      ["SCHEMA", {...base, files: [{...file, encoding: "base64"}]}],
      ["INVALID_MANIFEST_PATH", {...base, files: [{...file, path: "../notes.txt"}]}],
      ["INVALID_MANIFEST_PATH", {...base, files: [{...file, path: "/etc/passwd"}]}],
      ["INVALID_MANIFEST_PATH", {...base, files: [{...file, path: ".artifactserver/x.js"}]}],
      ["INVALID_MANIFEST_PATH", {...base, files: [{...file, path: "INDEX.html"}]}],
      ["INVALID_MANIFEST_PATH", {...base, files: [file, file]}],
      ["INVALID_INPUT", {...base, files: [file], remove: ["absent.txt"]}],
      ["INVALID_INPUT", {...base, files: [file], remove: ["notes.txt"]}],
      ["INVALID_INPUT", {...base, entryPath: "absent.html", files: [file]}],
      ["INVALID_INPUT", {...base, files: [file], name: "Renamed"}],
      ["INVALID_INPUT", {artifactId: created.artifact.id, files: [file]}],
      ["INVALID_INPUT", {expectedCurrentVersionId: created.version.id, files: [file], name: "New"}],
      ["INVALID_INPUT", {files: [file]}],
      ["PUBLISH_CONFLICT", {
        ...base,
        expectedCurrentVersionId: "ver_unknown",
        files: [file],
      }],
      ["ARTIFACT_NOT_FOUND", {...base, artifactId: unknownArtifactId, files: [file]}],
      ["IDEMPOTENCY_CONFLICT", {
        files: [{path: "index.html", text: "<p>Other</p>"}],
        idempotencyKey: "text-refusal-first-01",
        name: "Guarded",
      }],
    ];
    const codes = await Promise.all(
      invalid.map(([, input]) => refusalCode("artifact_publish_text", input)),
    );
    expect(codes).toEqual(invalid.map(([code]) => code));

    const next = await publish("artifact_publish_text", {
      ...base,
      files: [{path: "index.html", text: "<p>Next</p>"}],
    });
    expect(await refusal("artifact_publish_text", {...base, files: [file]}))
      .toMatchObject({code: "PUBLISH_CONFLICT", message: expect.stringContaining(next.version.id)});

    // Each right is separate: one to create, one to publish a version.
    const [creator, publisher, reader] = await Promise.all([
      ["artifact:create"],
      ["artifact:publish:any"],
      ["artifact:read"],
    ].map((capabilities, index) =>
      client.issueKey(null, `Limited key ${index}`, capabilities)
    ));
    if (creator === undefined || publisher === undefined || reader === undefined) {
      throw new Error("A test key is missing.");
    }
    const update = {...base, expectedCurrentVersionId: next.version.id, files: [file]};
    const denied = [
      await refusalCode("artifact_publish_text", {files: [file], name: "New"}, publisher),
      await refusalCode("artifact_publish_text", {files: [file], name: "New"}, reader),
      await refusalCode("artifact_publish_text", update, creator),
      await refusalCode("artifact_publish_text", update, reader),
    ];
    expect(denied).toEqual(denied.map(() => "AUTHORIZATION_DENIED"));

    // A restricted artifact answers like an unknown one.
    const owner = await client.member("Ada", "ada@example.test");
    const {artifact: hidden} =
      await client.publish(owner, installation, "Hidden", "restricted");
    const onHidden = {
      expectedCurrentVersionId: hidden.currentVersionId,
      files: [file],
    };
    expect(await refusal("artifact_publish_text", {...onHidden, artifactId: hidden.id}))
      .toEqual(await refusal("artifact_publish_text", {
        ...onHidden,
        artifactId: unknownArtifactId,
      }));

    expect(await versionCount(created.artifact.id)).toBe(2);
    expect((await client.listedNames(client.administrator)).toSorted())
      .toEqual(["Guarded", "Hidden"]);
    expect(output).toContain("http.request.completed");
    expect(output).not.toContain(secret);
    expect(await databaseContains("Guarded")).toBe(true);
    expect(await databaseContains(secret)).toBe(false);
  });

  test("AGT-002-B: an agent changes two passages of a file with a byte order mark and CRLF line endings, and every other byte stays the same", async () => {
    const before =
      "\ufeff# Title\r\n\r\nPrice: $1 é\r\nKeep\ttabs  \r\nLast line without end";
    const icon = Uint8Array.from([0, 159, 146, 150]);
    const base = await upload([
      {bytes: bytesOf(before), mediaType: "text/markdown", path: "README.md"},
      {bytes: icon, mediaType: "image/png", path: "icon.png"},
      {bytes: bytesOf("Price: $1"), mediaType: "text/plain", path: "other.txt"},
    ], {accessSetting: "public_link", kind: "new_artifact", name: "Notes"}, "README.md");
    const edit = {
      artifactId: base.artifact.id,
      edits: [
        // "$&" is ordinary text, not a replacement pattern.
        {newText: "Price: $& $2", oldText: "Price: $1"},
        // The second edit sees the result of the first one.
        {newText: "$2 €\r\n", oldText: "$2 é\r\nKeep\ttabs  \r\n"},
      ],
      expectedCurrentVersionId: base.version.id,
      idempotencyKey: "edit-two-passages-001",
      path: "README.md",
    };
    const edited = await publish("artifact_edit_text", edit);
    const after =
      "\ufeff# Title\r\n\r\nPrice: $& $2 €\r\nLast line without end";
    expect(await contentOf(edited, "README.md")).toEqual(bytesOf(after));
    expect(edited.version).toMatchObject({entryPath: "README.md", number: 2});
    expect((await stateOf(base.artifact.id)).manifest.entries).toMatchObject([
      {mediaType: "text/markdown", path: "README.md", sha256: digestOf(bytesOf(after))},
      {mediaType: "image/png", path: "icon.png", sha256: digestOf(icon)},
      {path: "other.txt", sha256: digestOf(bytesOf("Price: $1"))},
    ]);

    // An empty newText deletes the passage, and an exact retry of the first
    // edit still returns its original result.
    const deleted = await publish("artifact_edit_text", {
      ...edit,
      edits: [{newText: "", oldText: "\r\nLast line without end"}],
      expectedCurrentVersionId: edited.version.id,
      idempotencyKey: "edit-delete-passage-1",
    });
    expect(new TextDecoder("utf-8", {ignoreBOM: true})
      .decode(await contentOf(deleted, "README.md")))
      .toBe("\ufeff# Title\r\n\r\nPrice: $& $2 €");
    const retried = await publish("artifact_edit_text", edit);
    expect(retried.replayed).toBe(true);
    expect(retried.version).toEqual(edited.version);
    expect(await versionCount(base.artifact.id)).toBe(3);
  });

  test("AGT-002-F: an edit that does not match exactly once, changes nothing, or is stale creates no version", async () => {
    const page = "<p>aaa</p><p>same</p><p>same</p>";
    const base = await upload([
      {bytes: bytesOf(page), mediaType: html, path: "index.html"},
      {bytes: bytesOf("text"), mediaType: "image/png", path: "image.png"},
      {bytes: Uint8Array.from([0x61, 0xff]), mediaType: "text/plain", path: "broken.txt"},
      {bytes: bytesOf("a".repeat(mebibyte + 1)), mediaType: "text/plain", path: "large.txt"},
      {bytes: bytesOf(`x${"a".repeat(mebibyte - 1)}`), mediaType: "text/plain", path: "full.txt"},
    ], {accessSetting: "account_required", kind: "new_artifact", name: "Edits"});
    const target = {
      artifactId: base.artifact.id,
      expectedCurrentVersionId: base.version.id,
      path: "index.html",
    };

    expect(await refusal("artifact_edit_text", {
      ...target,
      edits: [{newText: "b", oldText: "<p>aaa</p>"}, {newText: "", oldText: "aaa"}],
    })).toMatchObject({
      code: "TEXT_NOT_FOUND",
      message: expect.stringContaining("edits[1]"),
    });
    expect(await refusal("artifact_edit_text", {...target, ...replace("<p>same</p>")}))
      .toMatchObject({
        code: "TEXT_NOT_UNIQUE",
        message: expect.stringMatching(/edits\[0\].* 2 times/u),
      });

    const invalid: readonly (readonly [string, RequestBody])[] = [
      // Overlapping passages are also ambiguous.
      ["TEXT_NOT_UNIQUE", {...target, ...replace("aa")}],
      ["INVALID_INPUT", {...target, ...replace("aaa", "aaa")}],
      ["INVALID_INPUT", {
        ...target,
        edits: [{newText: "b", oldText: "aaa"}, {newText: "aaa", oldText: "b"}],
      }],
      ["INVALID_INPUT", {...target, ...replace("aaa", "\udc00")}],
      ["INVALID_INPUT", {...target, ...replace("aaa", "b".repeat(mebibyte))}],
      ["SCHEMA", {...target, ...replace("")}],
      ["SCHEMA", {...target, edits: []}],
      ["SCHEMA", {
        ...target,
        edits: Array.from({length: 65}, () => ({newText: "b", oldText: "aaa"})),
      }],
      ["FILE_NOT_FOUND", {...target, ...replace("aaa"), path: "absent.html"}],
      ["FILE_NOT_EDITABLE", {...target, ...replace("text"), path: "image.png"}],
      ["FILE_NOT_EDITABLE", {...target, ...replace("a"), path: "broken.txt"}],
      ["FILE_NOT_EDITABLE", {...target, ...replace("a"), path: "large.txt"}],
      ["FILE_NOT_EDITABLE", {...target, ...replace("x", "xy"), path: "full.txt"}],
      ["PUBLISH_CONFLICT", {
        ...target,
        ...replace("aaa"),
        expectedCurrentVersionId: "ver_unknown",
      }],
    ];
    const codes = await Promise.all(
      invalid.map(([, input]) => refusalCode("artifact_edit_text", input)),
    );
    expect(codes).toEqual(invalid.map(([code]) => code));
    expect(await versionCount(base.artifact.id)).toBe(1);

    const first = {...target, ...replace("aaa"), idempotencyKey: "edit-reused-key-0001"};
    await publish("artifact_edit_text", first);
    // The base is stale now, so an absent passage is also a conflict.
    expect([
      await refusalCode("artifact_edit_text", {...target, ...replace("aaa", "other")}),
      await refusalCode("artifact_edit_text", {...target, ...replace("absent")}),
      await refusalCode("artifact_edit_text", {...first, ...replace("aaa", "other")}),
    ]).toEqual(["PUBLISH_CONFLICT", "PUBLISH_CONFLICT", "IDEMPOTENCY_CONFLICT"]);

    // An edit tells what a file contains, so it also needs the right to read.
    const [writer, reader] = await Promise.all([
      client.issueKey(null, "Writer", ["artifact:publish:any"]),
      client.issueKey(null, "Reader", ["artifact:read"]),
    ]);
    expect([
      await refusalCode("artifact_edit_text", {...target, ...replace("aaa")}, writer),
      await refusalCode("artifact_edit_text", {...target, ...replace("aaa")}, reader),
    ]).toEqual(["AUTHORIZATION_DENIED", "AUTHORIZATION_DENIED"]);
    expect(await versionCount(base.artifact.id)).toBe(2);
  });

  test("an edit with a hostile passage does not block the server", async () => {
    const half = "a".repeat(mebibyte / 4);
    const created = await publish("artifact_publish_text", {
      files: [{path: "a.txt", text: "a".repeat(mebibyte)}],
      name: "Repeated text",
    });
    const started = performance.now();
    expect(await refusalCode("artifact_edit_text", {
      artifactId: created.artifact.id,
      edits: [{newText: "", oldText: `${half}b${half}`}],
      expectedCurrentVersionId: created.version.id,
      path: "a.txt",
    })).toBe("TEXT_NOT_FOUND");
    // An indexOf search needs about 50 seconds for this passage.
    expect(performance.now() - started).toBeLessThan(5_000);
  });
});
