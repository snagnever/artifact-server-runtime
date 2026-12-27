import {mkdir, mkdtemp, rm, writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import path from "node:path";

import * as NodeFileSystem from "@effect/platform-node-shared/NodeFileSystem";
import {Effect, Redacted} from "effect";
import * as FetchHttpClient from "effect/unstable/http/FetchHttpClient";
import {afterAll, beforeAll, describe, expect, test} from "vitest";
import {z} from "zod";

import {
  type FilePublicationIntent,
  type FilePublicationResult,
  publishPath,
} from "../../src/client/file-publication-client.js";
import {
  commitStagedUpload,
  createStagedUpload,
  uploadEveryStagedFile,
} from "../support/publishing.js";
import {type KeyActor, RestrictedAccessClient} from "../support/restricted-access.js";
import {
  apiHeaders,
  createTestInstallation,
  removeTestInstallation,
  type RunningTestServer,
  startTestServer,
  type TestInstallation,
} from "../support/runtime-harness.js";

const versionSchema = z.object({
  artifact: z.object({currentVersionId: z.string()}).loose(),
  current: z.object({
    manifest: z.object({
      entries: z.array(z.object({mediaType: z.string(), path: z.string()}).loose()),
      entryPath: z.string(),
      routingMode: z.string(),
    }).loose(),
  }).loose(),
}).loose();
const text = "text/plain; charset=utf-8";
const html = "text/html; charset=utf-8";
const script = "\"\"\"Creates index.html.\"\"\"\nprint('page')\n";

describe("files that a new version keeps", () => {
  let agent: KeyActor;
  let client: RestrictedAccessClient;
  let directory: string;
  let installation: TestInstallation;
  let server: RunningTestServer;

  beforeAll(async () => {
    installation = await createTestInstallation();
    server = await startTestServer(installation);
    client = await RestrictedAccessClient.start(server, installation);
    agent = await client.issueKey(null, "Generator agent");
    directory = await mkdtemp(path.join(tmpdir(), "artifact-server-kept-files-"));
    await mkdir(path.join(directory, "site/generator"), {recursive: true});
    await mkdir(path.join(directory, "data"));
    await Promise.all([
      writeFile(path.join(directory, "site/home.html"), "<h1>First</h1>"),
      writeFile(path.join(directory, "site/generator/build.py"), script),
      writeFile(path.join(directory, "home.html"), "<h1>Second</h1>"),
      writeFile(path.join(directory, "data/rows.json"), "[]"),
    ]);
  });

  afterAll(async () => {
    await server.stop();
    await Promise.all([
      removeTestInstallation(installation),
      rm(directory, {force: true, recursive: true}),
    ]);
  });

  const publish = (
    input: string,
    command: Omit<FilePublicationIntent, "inputPath">,
    idempotencyKey: string = crypto.randomUUID(),
  ): Promise<FilePublicationResult> =>
    Effect.runPromise(publishPath({
      apiToken: Redacted.make(installation.apiToken, {label: "test-api-token"}),
      serverOrigin: server.baseUrl,
    }, {...command, idempotencyKey, inputPath: path.join(directory, input)}).pipe(
      Effect.provide(FetchHttpClient.layer),
      Effect.provide(NodeFileSystem.layer),
    ));

  const publishSite = () =>
    publish("site", {
      entryPath: "home.html",
      routingMode: "spa",
      target: {accessSetting: "account_required", kind: "new_artifact", tags: []},
    });

  const stateOf = async (artifactId: string) =>
    versionSchema.parse(
      (await client.mcp(agent, "artifact_get", {artifactId})).structured,
    );

  test("AGT-015-B: a new page from disk keeps the script of the page, which an agent can read and edit", async () => {
    const created = await publishSite();
    const {id} = created.artifact;
    const target = {
      artifactId: id,
      expectedCurrentVersionId: created.version.id,
      keepOtherFiles: true,
      kind: "new_version",
    } as const;
    const key = crypto.randomUUID();
    const second = await publish("home.html", {target}, key);
    expect((await stateOf(id)).current.manifest).toMatchObject({
      entries: [
        {mediaType: text, path: "generator/build.py"},
        {mediaType: html, path: "home.html"},
      ],
      entryPath: "home.html",
      routingMode: "spa",
    });

    const read = await client.mcp(agent, "artifact_read_file", {
      artifactId: id,
      path: "generator/build.py",
    });
    expect(read.structured).toMatchObject({content: script, encoding: "utf8"});
    const edited = await client.mcp(agent, "artifact_edit_text", {
      artifactId: id,
      edits: [{newText: "Writes", oldText: "Creates"}],
      expectedCurrentVersionId: second.version.id,
      idempotencyKey: crypto.randomUUID(),
      path: "generator/build.py",
    });
    expect(edited.isError).toBe(false);

    // A retry prepares the same files, also after a later version.
    expect(await publish("home.html", {target}, key))
      .toMatchObject({replayed: true, version: {id: second.version.id}});

    // A directory without a page adds its files and does not change the entry file.
    const {artifact} = await stateOf(id);
    await publish("data", {
      target: {...target, expectedCurrentVersionId: artifact.currentVersionId},
    });
    expect((await stateOf(id)).current.manifest).toMatchObject({
      entries: [
        {path: "generator/build.py"},
        {path: "home.html"},
        {path: "rows.json"},
      ],
      entryPath: "home.html",
    });
  });

  test("AGT-015-F: without the option only the upload stays, and a refused request creates no version", async () => {
    const created = await publishSite();
    const {id} = created.artifact;
    const target = {
      artifactId: id,
      expectedCurrentVersionId: created.version.id,
      kind: "new_version",
    } as const;
    const second = await publish("home.html", {target});
    expect((await stateOf(id)).current.manifest.entries)
      .toMatchObject([{path: "home.html"}]);

    await expect(publish("home.html", {target: {...target, keepOtherFiles: true}}))
      .rejects.toMatchObject({serverCode: "PUBLISH_CONFLICT"});
    await expect(publish("data", {
      target: {...target, expectedCurrentVersionId: second.version.id},
    })).rejects.toMatchObject({reason: "invalid_entry"});

    // An upload with a missing file stays incomplete when the version keeps files.
    const files = [
      {bytes: new TextEncoder().encode("<h1>Third</h1>"), mediaType: html, path: "home.html"},
      {bytes: new TextEncoder().encode("{}"), mediaType: "application/json", path: "a.json"},
    ];
    const upload = await createStagedUpload(server, installation, "home.html", files);
    const keep = {
      ...target,
      expectedCurrentVersionId: second.version.id,
      keepOtherFiles: true,
    };
    const incomplete = await fetch(upload.body.commitUrl, {
      body: JSON.stringify({target: keep}),
      headers: apiHeaders(installation, crypto.randomUUID()),
      method: "POST",
    });
    expect(await incomplete.json()).toMatchObject({error: {code: "UPLOAD_INCOMPLETE"}});
    expect((await stateOf(id)).artifact.currentVersionId).toBe(second.version.id);

    await uploadEveryStagedFile(installation, upload.body, files);
    const third = await commitStagedUpload(
      installation,
      upload.body,
      crypto.randomUUID(),
      keep,
    );
    expect(third.body.version.number).toBe(3);
  });
});
