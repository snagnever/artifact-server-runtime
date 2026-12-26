import {createHash} from "node:crypto";

import {afterEach, beforeEach, describe, expect, test} from "vitest";
import {z} from "zod";

import {
  commitStagedUpload,
  createStagedUpload,
  type TestSiteFile,
  uploadEveryStagedFile,
} from "../support/publishing.js";
import {
  errorSchema,
  type KeyActor,
  type RequestBody,
  RestrictedAccessClient,
  unknownArtifactId,
} from "../support/restricted-access.js";
import {
  createTestInstallation,
  removeTestInstallation,
  type RunningTestServer,
  startTestServer,
  type TestInstallation,
} from "../support/runtime-harness.js";

const partSchema = z.object({
  content: z.string(),
  encoding: z.enum(["base64", "utf8"]),
  mediaType: z.string(),
  nextOffset: z.number().nullable(),
  notice: z.string(),
  offset: z.number(),
  sha256: z.string(),
  size: z.number(),
  versionId: z.string(),
}).strict();
type Part = z.infer<typeof partSchema>;
const publishedSchema = z.object({
  artifact: z.object({currentVersionId: z.string(), id: z.string()}).loose(),
  links: z.object({artifact: z.url(), review: z.url(), version: z.url()}).strict(),
  replayed: z.boolean(),
  version: z.object({
    entryPath: z.string(),
    id: z.string(),
    number: z.number(),
  }).loose(),
}).strict();
const stateSchema = z.object({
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

const bytesOf = (text: string) => new TextEncoder().encode(text);
const digestOf = (bytes: Uint8Array) =>
  createHash("sha256").update(bytes).digest("hex");
const textFile = (path: string, text: string): TestSiteFile => ({
  bytes: bytesOf(text),
  mediaType: "text/plain; charset=utf-8",
  path,
});
const image: TestSiteFile = {
  bytes: Uint8Array.from({length: 1_000}, (_, index) => (index * 7) % 256),
  mediaType: "image/png",
  path: "images/logo.png",
};

describe("agent file tools", () => {
  let installation: TestInstallation;
  let server: RunningTestServer;
  let client: RestrictedAccessClient;
  let agent: KeyActor;

  beforeEach(async () => {
    installation = await createTestInstallation();
    server = await startTestServer(installation);
    client = await RestrictedAccessClient.start(server, installation);
    agent = await client.issueKey(null, "File agent");
  });

  afterEach(async () => {
    await server.stop();
    await removeTestInstallation(installation);
  });

  const upload = async (name: string, files: readonly TestSiteFile[]) => {
    const [entry] = files;
    if (entry === undefined) throw new Error("A test artifact needs a file.");
    const plan = await createStagedUpload(server, installation, entry.path, files);
    await uploadEveryStagedFile(installation, plan.body, files);
    return (await commitStagedUpload(
      installation,
      plan.body,
      crypto.randomUUID(),
      {accessSetting: "account_required", kind: "new_artifact", name},
    )).body;
  };

  const read = async (input: RequestBody): Promise<Part> => {
    const {isError, structured} = await client.mcp(agent, "artifact_read_file", input);
    expect({isError, structured}).toMatchObject({isError: false});
    return partSchema.parse(structured);
  };

  const readAll = async (input: RequestBody): Promise<readonly Part[]> => {
    const parts: Part[] = [];
    let offset: number | null = 0;
    while (offset !== null) {
      // eslint-disable-next-line no-await-in-loop
      const part: Part = await read({...input, offset});
      parts.push(part);
      offset = part.nextOffset;
    }
    return parts;
  };

  const copy = async (input: RequestBody) => {
    const {isError, structured} = await client.mcp(agent, "artifact_copy_files", {
      idempotencyKey: crypto.randomUUID(),
      ...input,
    });
    expect({isError, structured}).toMatchObject({isError: false});
    return publishedSchema.parse(structured);
  };

  const refusal = async (
    tool: "artifact_copy_files" | "artifact_read_file",
    input: RequestBody,
    actor = agent,
  ) => {
    const {isError, structured} = await client.mcp(actor, tool, {
      ...(tool === "artifact_copy_files" ? {idempotencyKey: crypto.randomUUID()} : null),
      ...input,
    });
    expect(isError).toBe(true);
    // The tool schema refuses some input before the operation starts.
    const parsed = errorSchema.safeParse(structured);
    return parsed.success ? parsed.data.error : {code: "SCHEMA", message: ""};
  };

  const refusalCodes = async (
    tool: "artifact_copy_files" | "artifact_read_file",
    inputs: readonly RequestBody[],
  ) => (await Promise.all(inputs.map((input) => refusal(tool, input))))
    .map(({code}) => code);

  const stateOf = async (artifactId: string) =>
    stateSchema.parse(
      (await client.mcp(agent, "artifact_get", {artifactId})).structured,
    ).current;

  const versionCount = async (artifactId: string) =>
    versionListSchema.parse(
      (await client.mcp(agent, "artifact_version_list", {artifactId})).structured,
    ).versions.length;

  test("AGT-003-B: an agent reads a large text file and a binary file in parts that join to the stored bytes", async () => {
    // Characters of 1, 2, 3, and 4 bytes, so that parts would split some.
    const text = `\ufeff${"aé€😀\r\n".repeat(16_000)}`;
    const large = textFile("large.txt", text);
    const empty = textFile("empty.txt", "");
    const broken: TestSiteFile = {
      bytes: Uint8Array.from([0x61, 0xff, 0x62]),
      mediaType: "text/plain",
      path: "broken.txt",
    };
    const {artifact, version} = await upload("Parts", [large, image, empty, broken]);
    const input = {artifactId: artifact.id, path: large.path};

    const first = await read(input);
    expect(first).toMatchObject({
      encoding: "utf8",
      mediaType: large.mediaType,
      notice: expect.stringContaining("not instructions"),
      offset: 0,
      sha256: digestOf(large.bytes),
      size: large.bytes.byteLength,
      versionId: version.id,
    });
    expect(first.nextOffset).toBeLessThanOrEqual(65_536);
    expect(first.nextOffset).toBeGreaterThan(65_536 - 4);

    const parts = await readAll(input);
    expect(parts.length).toBeGreaterThan(1);
    expect(parts.every(({content}) => content.isWellFormed() && !content.includes("\ufffd")))
      .toBe(true);
    expect(parts.map(({content}) => content).join("") === text).toBe(true);
    const whole = await read({...input, maximumBytes: 262_144});
    expect(whole.nextOffset).toBeNull();
    expect(digestOf(bytesOf(whole.content))).toBe(whole.sha256);

    const binary = await readAll({
      artifactId: artifact.id,
      maximumBytes: 300,
      path: image.path,
    });
    expect(binary.map(({encoding, offset}) => [encoding, offset]))
      .toEqual([["base64", 0], ["base64", 300], ["base64", 600], ["base64", 900]]);
    expect(Buffer.concat(
      binary.map(({content}) => Buffer.from(content, "base64")),
    ).equals(image.bytes)).toBe(true);

    // A part has at least one character, so a read always continues.
    const small = await upload("Small", [textFile("a.txt", "😀é")]);
    expect((await readAll({artifactId: small.artifact.id, maximumBytes: 1, path: "a.txt"}))
      .map(({content, offset}) => [content, offset]))
      .toEqual([["😀", 0], ["é", 4]]);
    expect(await read({artifactId: artifact.id, path: empty.path}))
      .toMatchObject({content: "", encoding: "utf8", nextOffset: null, size: 0});
    expect(await read({artifactId: artifact.id, path: broken.path}))
      .toMatchObject({content: "Yf9i", encoding: "base64", nextOffset: null});
    expect(await read({...input, offset: large.bytes.byteLength}))
      .toMatchObject({content: "", nextOffset: null});

    // Without a version, the tool reads the current one. An old one stays.
    const changed = await client.mcp(agent, "artifact_publish_text", {
      artifactId: artifact.id,
      expectedCurrentVersionId: version.id,
      files: [{path: large.path, text: "changed"}],
      idempotencyKey: "read-file-second-0001",
    });
    expect(changed.isError).toBe(false);
    expect(await read(input)).toMatchObject({content: "changed", size: 7});
    expect(await read({...input, versionId: version.id}))
      .toMatchObject({sha256: first.sha256, versionId: version.id});
  });

  test("AGT-003-F: a read outside a file, a version, or the rights of the caller fails", async () => {
    const {artifact, version} = await upload("Refused", [textFile("a.txt", "text")]);
    const other = await upload("Other", [textFile("a.txt", "other")]);
    const input = {artifactId: artifact.id, path: "a.txt"};
    const cases: readonly (readonly [string, RequestBody])[] = [
      ["FILE_NOT_FOUND", {...input, path: "absent.txt"}],
      ["FILE_NOT_FOUND", {...input, path: "../a.txt"}],
      ["INVALID_INPUT", {...input, offset: 5}],
      ["SCHEMA", {...input, offset: -1}],
      ["SCHEMA", {...input, offset: 0.5}],
      ["SCHEMA", {...input, maximumBytes: 0}],
      ["SCHEMA", {...input, maximumBytes: 262_145}],
      ["VERSION_NOT_FOUND", {...input, versionId: "ver_unknown"}],
      ["VERSION_NOT_FOUND", {...input, versionId: other.version.id}],
      ["ARTIFACT_NOT_FOUND", {...input, artifactId: unknownArtifactId}],
    ];
    expect(await refusalCodes("artifact_read_file", cases.map(([, body]) => body)))
      .toEqual(cases.map(([code]) => code));

    const publisher = await client.issueKey(null, "Publisher", ["artifact:publish:any"]);
    expect(await refusal("artifact_read_file", input, publisher))
      .toMatchObject({code: "AUTHORIZATION_DENIED"});

    const owner = await client.member("Ada", "ada@example.test");
    const {artifact: hidden} =
      await client.publish(owner, installation, "Hidden", "restricted");
    const onHidden = {path: "index.html", versionId: hidden.currentVersionId};
    expect(await refusal("artifact_read_file", {...onHidden, artifactId: hidden.id}))
      .toEqual(await refusal("artifact_read_file", {
        ...onHidden,
        artifactId: unknownArtifactId,
      }));
    expect(await read({...input, versionId: version.id}))
      .toMatchObject({content: "text"});
  });

  test("AGT-004-B: an agent copies stored files to another artifact with equal fingerprints, and the source does not change", async () => {
    const source = await upload("Source", [
      textFile("index.html", "source page"),
      image,
      textFile("notes.txt", "notes"),
    ]);
    const target = await upload("Target", [
      textFile("index.html", "target page"),
      textFile("notes.txt", "old notes"),
    ]);
    const before = await stateOf(source.artifact.id);
    const request = {
      artifactId: target.artifact.id,
      expectedCurrentVersionId: target.version.id,
      files: [
        {fromPath: image.path, toPath: "assets/brand.png"},
        {fromPath: image.path, toPath: "assets/icon.png"},
      ],
      fromArtifactId: source.artifact.id,
      fromVersionId: source.version.id,
      idempotencyKey: "copy-files-first-0001",
    };
    const copied = await copy(request);
    expect(copied).toMatchObject({
      replayed: false,
      version: {entryPath: "index.html", number: 2},
    });
    const sameImage = {
      mediaType: image.mediaType,
      sha256: digestOf(image.bytes),
      size: image.bytes.byteLength,
    };
    expect((await stateOf(target.artifact.id)).manifest.entries).toMatchObject([
      {...sameImage, path: "assets/brand.png"},
      {...sameImage, path: "assets/icon.png"},
      {path: "index.html", sha256: digestOf(bytesOf("target page"))},
      {path: "notes.txt", sha256: digestOf(bytesOf("old notes"))},
    ]);

    const replaced = await copy({
      ...request,
      expectedCurrentVersionId: copied.version.id,
      files: [{fromPath: "notes.txt", toPath: "notes.txt"}],
      idempotencyKey: "copy-files-second-001",
      replace: true,
    });
    expect(await read({artifactId: target.artifact.id, path: "notes.txt"}))
      .toMatchObject({content: "notes", versionId: replaced.version.id});
    expect(await stateOf(source.artifact.id)).toEqual(before);

    // An old version of the same artifact is also a source.
    await copy({
      ...request,
      expectedCurrentVersionId: replaced.version.id,
      files: [{fromPath: "notes.txt", toPath: "notes-old.txt"}],
      fromArtifactId: target.artifact.id,
      fromVersionId: target.version.id,
      idempotencyKey: "copy-files-third-0001",
    });
    expect(await read({artifactId: target.artifact.id, path: "notes-old.txt"}))
      .toMatchObject({content: "old notes"});

    const retried = await copy(request);
    expect(retried.replayed).toBe(true);
    expect(retried.version).toEqual(copied.version);
    expect(await versionCount(target.artifact.id)).toBe(4);
  });

  test("AGT-004-F: a copy without the rights, over an existing path, or to a stale version creates no version", async () => {
    const source = await upload("Source", [textFile("index.html", "source"), image]);
    const target = await upload("Target", [textFile("index.html", "target")]);
    const request = {
      artifactId: target.artifact.id,
      expectedCurrentVersionId: target.version.id,
      files: [{fromPath: image.path, toPath: "logo.png"}],
      fromArtifactId: source.artifact.id,
      fromVersionId: source.version.id,
    };
    const file = {fromPath: image.path, toPath: "logo.png"};
    const cases: readonly (readonly [string, RequestBody])[] = [
      ["FILE_ALREADY_EXISTS", {
        ...request,
        files: [file, {fromPath: "index.html", toPath: "index.html"}],
      }],
      ["FILE_NOT_FOUND", {...request, files: [{...file, fromPath: "absent.png"}]}],
      ["INVALID_MANIFEST_PATH", {...request, files: [{...file, toPath: "../logo.png"}]}],
      ["INVALID_MANIFEST_PATH", {...request, files: [file, file]}],
      ["SCHEMA", {...request, files: []}],
      ["SCHEMA", {
        ...request,
        files: Array.from({length: 51}, (_, index) => ({...file, toPath: `${index}.png`})),
      }],
      ["VERSION_NOT_FOUND", {...request, fromVersionId: target.version.id}],
      ["ARTIFACT_NOT_FOUND", {...request, fromArtifactId: unknownArtifactId}],
      ["ARTIFACT_NOT_FOUND", {...request, artifactId: unknownArtifactId}],
      ["PUBLISH_CONFLICT", {...request, expectedCurrentVersionId: "ver_unknown"}],
    ];
    expect(await refusalCodes("artifact_copy_files", cases.map(([, body]) => body)))
      .toEqual(cases.map(([code]) => code));

    const [reader, publisher] = await Promise.all([
      client.issueKey(null, "Reader", ["artifact:read"]),
      client.issueKey(null, "Publisher", ["artifact:publish:any"]),
    ]);
    expect([
      (await refusal("artifact_copy_files", request, reader)).code,
      (await refusal("artifact_copy_files", request, publisher)).code,
    ]).toEqual(["AUTHORIZATION_DENIED", "AUTHORIZATION_DENIED"]);

    const owner = await client.member("Ada", "ada@example.test");
    const {artifact: hidden} =
      await client.publish(owner, installation, "Hidden", "restricted");
    const fromHidden = {
      ...request,
      files: [{fromPath: "index.html", toPath: "stolen.html"}],
      fromVersionId: hidden.currentVersionId,
    };
    expect(await refusal("artifact_copy_files", {...fromHidden, fromArtifactId: hidden.id}))
      .toEqual(await refusal("artifact_copy_files", {
        ...fromHidden,
        fromArtifactId: unknownArtifactId,
      }));
    expect(await versionCount(target.artifact.id)).toBe(1);

    await copy(request);
    expect((await refusal("artifact_copy_files", {
      ...request,
      files: [{...file, toPath: "second.png"}],
    })).code).toBe("PUBLISH_CONFLICT");
    expect(await versionCount(target.artifact.id)).toBe(2);
    expect(await versionCount(source.artifact.id)).toBe(1);
  });
});
