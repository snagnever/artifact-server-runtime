import {spawn} from "node:child_process";
import {mkdir, mkdtemp, readdir, readFile, rm, writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import path from "node:path";

import {Effect} from "effect";
import {afterAll, beforeAll, describe, expect, test} from "vitest";
import {z} from "zod";

import {checkCompactIntegrity} from "../../src/lifecycle/integrity-check.js";
import {fetchLoopbackContent} from "../support/fetch-loopback-content.js";
import {
  createStagedUpload,
  type TestSiteFile,
  uploadEveryStagedFile,
} from "../support/publishing.js";
import {
  type Actor,
  errorSchema,
  type KeyActor,
  type RequestBody,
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

const generatorSchema = z.object({
  files: z.array(z.object({path: z.string(), sha256: z.string()}).loose()),
  warnings: z.array(z.unknown()),
}).loose();
const answerSchema = z.object({
  generator: generatorSchema.nullable(),
  notice: z.string().nullable().optional(),
});
const publishedSchema = z.object({
  artifact: z.object({currentVersionId: z.string(), id: z.string()}).loose(),
}).loose();

const script = "import json\n\nprint(json.load(open('rows.json')))\n";
const logo = new Uint8Array(Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64",
));
const image: TestSiteFile = {bytes: logo, mediaType: "image/png", path: "images/logo.png"};
const repository = path.resolve(import.meta.dirname, "../..");

function codeOf(answer: {readonly structured: unknown}): string {
  return errorSchema.parse(answer.structured).error.code;
}

describe("the generator of a page", () => {
  let ana: KeyActor;
  let ben: KeyActor;
  let client: RestrictedAccessClient;
  let directory: string;
  let installation: TestInstallation;
  let server: RunningTestServer;

  beforeAll(async () => {
    installation = await createTestInstallation();
    server = await startTestServer(installation);
    client = await RestrictedAccessClient.start(server, installation);
    [ana, ben] = await Promise.all([
      client.member("Ana", "ana@example.com"),
      client.member("Ben", "ben@example.com"),
    ]);
    directory = await mkdtemp(path.join(tmpdir(), "artifact-server-generator-"));
  });

  afterAll(async () => {
    await server.stop();
    await Promise.all([
      removeTestInstallation(installation),
      rm(directory, {force: true, recursive: true}),
    ]);
  });

  const publish = async (
    accessSetting: TestArtifact["accessSetting"] = "account_required",
  ) => client.publish(ana, installation, "Sales", accessSetting);

  const upload = async (actor: KeyActor, files: readonly TestSiteFile[]) => {
    const caller = {...installation, apiToken: actor.token};
    const {body} = await createStagedUpload(server, caller, files[0]?.path ?? "", files);
    await uploadEveryStagedFile(caller, body, files);
    return body.uploadId;
  };

  const save = (actor: KeyActor, artifact: TestArtifact, input: RequestBody) =>
    client.mcp(actor, "artifact_generator_save", {
      artifactId: artifact.id,
      expectedCurrentVersionId: artifact.currentVersionId,
      ...input,
    });

  const find = async (actor: KeyActor, artifactId: string, versionId: string | null = null) =>
    answerSchema.parse(
      (await client.mcp(actor, "artifact_generator_get", {artifactId, versionId})).structured,
    );

  const runCli = (argumentsToPass: readonly string[]) =>
    new Promise<{readonly code: number | null; readonly output: string}>((resolve, reject) => {
      const child = spawn(
        path.join(repository, "node_modules/.bin/tsx"),
        [path.join(repository, "src/cli/main.ts"), "generator", ...argumentsToPass],
        {
          cwd: directory,
          env: {
            ...process.env,
            ARTIFACT_SERVER_API_TOKEN: ana.token,
            ARTIFACT_SERVER_HOME: path.join(directory, "home"),
            ARTIFACT_SERVER_URL: server.baseUrl,
          },
        },
      );
      let output = "";
      child.stdout.on("data", (chunk: Buffer) => output += chunk.toString("utf8"));
      child.stderr.on("data", (chunk: Buffer) => output += chunk.toString("utf8"));
      child.once("error", reject);
      child.once("close", (code) => resolve({code, output}));
    });

  test("AGT-016-B: an agent saves the script of a page, a later version keeps it, and the agent of another editor reads it", async () => {
    const {artifact} = await publish();
    const first = await save(ana, artifact, {
      command: "python build.py",
      entryPath: "build.py",
      files: [{path: "build.py", text: script}, {path: "rows.json", text: "[1]"}],
    });
    expect(first.structured).toMatchObject({
      command: "python build.py",
      entryPath: "build.py",
      files: [
        {path: "build.py", savedBy: {name: expect.any(String)}, savedByYou: true},
        {path: "rows.json", savedByYou: true},
      ],
      savedForThisVersion: true,
      version: {number: 1},
      warnings: [],
    });

    const second = publishedSchema.parse((await client.mcp(ana, "artifact_publish_text", {
      artifactId: artifact.id,
      expectedCurrentVersionId: artifact.currentVersionId,
      files: [{path: "index.html", text: "<!doctype html><title>Sales 2</title>"}],
      idempotencyKey: crypto.randomUUID(),
    })).structured).artifact;
    const read = await find(ben, artifact.id);
    expect(read.notice).toContain("ask before you run them");
    expect(read.generator).toMatchObject({
      savedForThisVersion: false,
      version: {id: artifact.currentVersionId, number: 1},
    });
    expect((await client.mcp(ben, "artifact_get", {artifactId: artifact.id})).structured)
      .toMatchObject({generator: {fileCount: 2, savedByYou: false, savedForThisVersion: false}});

    const start = await client.mcp(ben, "artifact_generator_read_file", {
      artifactId: artifact.id,
      maximumBytes: 10,
      path: "build.py",
    });
    expect(start.structured).toMatchObject({
      content: script.slice(0, 10),
      encoding: "utf8",
      nextOffset: 10,
      savedByYou: false,
      versionId: artifact.currentVersionId,
    });

    // Ben changes the data. The script keeps its author, because its bytes are the same.
    const target = {...artifact, currentVersionId: second.currentVersionId};
    const changed = await save(ben, target, {
      files: [{path: "build.py", text: script}, {path: "rows.json", text: "[2]"}],
      keepOtherFiles: true,
    });
    expect(changed.structured).toMatchObject({
      command: "python build.py",
      entryPath: "build.py",
      files: [{path: "build.py", savedByYou: false}, {path: "rows.json", savedByYou: true}],
      savedForThisVersion: true,
      version: {number: 2},
    });
    expect((await find(ana, artifact.id, artifact.currentVersionId)).generator)
      .toMatchObject({version: {number: 1}});

    expect((await client.mcp(ana, "artifact_generator_delete", {artifactId: artifact.id}))
      .structured).toEqual({artifactId: artifact.id, deletedVersions: 2});
    expect(await find(ana, artifact.id)).toEqual({generator: null, notice: null});
    expect((await client.mcp(ana, "artifact_get", {artifactId: artifact.id})).structured)
      .toMatchObject({generator: null});
  });

  test("AGT-016-F: a visitor, a reader, and a person without access get no file, and no copy of the page has one", async () => {
    const {artifact, versionUrl} = await publish("public_link");
    expect((await save(ana, artifact, {files: [{path: "build.py", text: script}]})).isError)
      .toBe(false);
    const route = `/api/v1/artifacts/${artifact.id}/generator`;
    const reader = await client.issueKey(null, "Reader", ["artifact:read"]);
    const publisher = await client.issueKey(null, "Publisher", [
      "artifact:create",
      "artifact:publish:any",
    ]);
    const statusOf = async (actor: Actor | null, method: string, target = route) =>
      (await client.api(actor, method, target)).status;

    // The public address shows the page and not the script.
    expect((await fetchLoopbackContent(new URL(versionUrl))).status).toBe(200);
    expect((await fetchLoopbackContent(new URL("build.py", versionUrl))).status).toBe(404);
    expect(await statusOf(null, "GET")).toBe(401);
    expect(await statusOf(null, "GET", `${route}/content?path=build.py`)).toBe(401);
    expect(await statusOf(null, "DELETE")).toBe(401);
    expect(await statusOf(reader, "GET")).toBe(403);
    expect(await statusOf(reader, "GET", `${route}/content?path=build.py`)).toBe(403);
    expect(await statusOf(reader, "DELETE")).toBe(403);
    expect(await statusOf(publisher, "GET")).toBe(403);
    const refused = await save(reader, artifact, {files: [{path: "build.py", text: "x"}]});
    expect(codeOf(refused)).toBe("AUTHORIZATION_DENIED");
    expect((await client.mcp(reader, "artifact_get", {artifactId: artifact.id})).structured)
      .toMatchObject({generator: null});

    const manifest = await client.mcp(ana, "artifact_get", {artifactId: artifact.id});
    expect(JSON.stringify(manifest.structured)).not.toContain("\"path\":\"build.py\"");
    await client.mcp(ana, "artifact_set_template", {
      artifactId: artifact.id,
      description: "A page with sales",
    });
    const copy = publishedSchema.parse(
      (await client.mcp(ben, "artifact_create_from_template", {
        idempotencyKey: crypto.randomUUID(),
        name: "Copy",
        templateArtifactId: artifact.id,
      })).structured,
    );
    expect(await find(ben, copy.artifact.id)).toEqual({generator: null, notice: null});

    const hidden = await publish("restricted");
    await save(ana, hidden.artifact, {files: [{path: "build.py", text: script}]});
    const denied = await client.mcp(ben, "artifact_generator_get", {
      artifactId: hidden.artifact.id,
    });
    expect(codeOf(denied)).toBe("ARTIFACT_NOT_FOUND");

    const stale = await save(ana, {...artifact, currentVersionId: "ver_other"}, {
      files: [{path: "build.py", text: "other"}],
    });
    expect(codeOf(stale)).toBe("PUBLISH_CONFLICT");
    const unknown = await client.mcp(ana, "artifact_generator_read_file", {
      artifactId: artifact.id,
      path: "index.html",
    });
    expect(codeOf(unknown)).toBe("FILE_NOT_FOUND");
  });

  test("AGT-017-B: a script with an image comes from an upload and from the CLI, and returns with the same bytes", async () => {
    const {artifact} = await publish();
    const saved = await save(ana, artifact, {
      files: [{path: "build.py", text: "rows = '/Users/ana/rows.csv'\n"}],
      uploadId: await upload(ana, [image]),
    });
    expect(saved.structured).toMatchObject({
      entryPath: "build.py",
      files: [{path: "build.py"}, {mediaType: "image/png", path: "images/logo.png"}],
      warnings: [{kind: "private_path", line: 1, path: "build.py"}],
    });
    expect((await client.mcp(ben, "artifact_generator_read_file", {
      artifactId: artifact.id,
      path: "images/logo.png",
    })).structured).toMatchObject({
      content: Buffer.from(logo).toString("base64"),
      encoding: "base64",
    });

    const source = path.join(directory, "source");
    await mkdir(path.join(source, "images"), {recursive: true});
    await Promise.all([
      writeFile(path.join(source, "build.py"), script),
      writeFile(path.join(source, "images/logo.png"), logo),
    ]);
    const sent = await runCli([
      "save", artifact.id, source,
      "--expected-version", artifact.currentVersionId,
      "--run", "python build.py",
    ]);
    expect(sent).toMatchObject({code: 0});
    const output = path.join(directory, "output");
    expect(await runCli(["get", artifact.id, "--output", output])).toMatchObject({code: 0});
    expect(await readFile(path.join(output, "build.py"), "utf8")).toBe(script);
    expect(new Uint8Array(await readFile(path.join(output, "images/logo.png")))).toEqual(logo);
    expect((await readdir(output)).toSorted()).toEqual(["build.py", "images"]);
    expect(await runCli(["get", artifact.id, "--output", output]))
      .toMatchObject({code: 1, output: expect.stringContaining("not empty")});

    // The integrity check of a backup also reads the files of generators.
    const report = await Effect.runPromise(checkCompactIntegrity(installation.dataDirectory));
    expect(report).toMatchObject({problems: [], status: "healthy"});
  }, 60_000);

  test("AGT-017-F: a secret, a wrong type, and a file that is too large are refused, and nothing is saved", async () => {
    const {artifact} = await publish();
    const token = ["ghp", "aB3".repeat(12)].join("_");
    const secret = {path: "build.py", text: `import os\ntoken = "${token}"\n`};
    const refusals: readonly (readonly [RequestBody, string])[] = [
      [{files: [secret]}, "FILE_REFUSED"],
      [{command: `T=${token} python a.py`, files: [{path: "a.py", text: ""}]}, "FILE_REFUSED"],
      [{files: [{path: ".env", text: "A=1"}]}, "FILE_REFUSED"],
      [{files: [{path: "tool.exe", text: "A=1"}]}, "FILE_REFUSED"],
      [{files: [{path: "logo.png", text: "import os"}]}, "FILE_REFUSED"],
      [{files: [{path: "a.py", text: "a".repeat(1_048_577)}]}, "FILE_TOO_LARGE"],
      [{files: []}, "INVALID_INPUT"],
      [{files: [{path: "a.py", text: ""}, {path: "b.py", text: ""}]}, "INVALID_INPUT"],
      [{files: [{path: "../a.py", text: ""}]}, "FILE_REFUSED"],
      [{files: [{path: "a.py", text: ""}, {path: "A.py", text: ""}], entryPath: "a.py"}, "INVALID_MANIFEST_PATH"],
      [{files: [{path: "a.py", text: ""}], uploadId: await upload(ben, [image])}, "UPLOAD_NOT_FOUND"],
    ];
    const answers = await Promise.all(
      refusals.map(([input]) => save(ana, artifact, input)),
    );
    expect(answers.map(codeOf)).toEqual(refusals.map(([, code]) => code));
    expect(JSON.stringify(answers)).not.toContain(token);
    expect(errorSchema.parse((await save(ana, artifact, {files: [secret]})).structured))
      .toMatchObject({error: {message: expect.stringContaining("in line 2")}});

    // An upload gets the same checks, and so does the CLI before it sends a byte.
    const uploaded = await save(ana, artifact, {
      uploadId: await upload(ana, [{
        bytes: new TextEncoder().encode(secret.text),
        mediaType: "text/plain",
        path: "build.py",
      }]),
    });
    expect(codeOf(uploaded)).toBe("FILE_REFUSED");
    const source = path.join(directory, "unsafe");
    await mkdir(source);
    await writeFile(path.join(source, "build.py"), secret.text);
    const local = await runCli([
      "save", artifact.id, source, "--expected-version", artifact.currentVersionId,
    ]);
    expect(local).toMatchObject({
      code: 1,
      output: expect.stringContaining("No file was sent."),
    });
    expect(local.output).not.toContain(token);
    expect(await find(ana, artifact.id)).toEqual({generator: null, notice: null});
  }, 60_000);
});
