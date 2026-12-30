import {createHash} from "node:crypto";

import {afterEach, beforeEach, describe, expect, test} from "vitest";

import {publishNew} from "../support/publishing.js";
import {
  errorSchema,
  type KeyActor,
  RestrictedAccessClient,
} from "../support/restricted-access.js";
import {
  createTestInstallation,
  removeTestInstallation,
  type RunningTestServer,
  startTestServer,
  type TestInstallation,
} from "../support/runtime-harness.js";

const quota = {bytes: 10_000, files: 8};

const declared = (letter: string, size: number, path = "index.html") => ({
  path,
  sha256: createHash("sha256").update(letter.repeat(size)).digest("hex"),
  size,
});

describe("the storage quota of an installation", () => {
  let installation: TestInstallation;
  let server: RunningTestServer;
  let client: RestrictedAccessClient;
  let ana: KeyActor;

  beforeEach(async () => {
    installation = await createTestInstallation();
    server = await startTestServer(installation, {
      limits: {proxyCount: 0, requestLimits: null, storageQuota: quota},
    });
    client = await RestrictedAccessClient.start(server, installation);
    ana = await client.member("Ana", "ana@example.com");
  });

  afterEach(async () => {
    await server.stop();
    await removeTestInstallation(installation);
  });

  const plan = async (files: readonly {
    readonly path: string;
    readonly sha256: string;
    readonly size: number;
  }[]) => {
    const response = await client.api(ana, "POST", "/api/v1/uploads", {
      entryPath: files[0]?.path ?? "",
      files: files.map((file) => ({...file, mediaType: "text/html"})),
    });
    return response.ok
      ? response.status
      : errorSchema.parse(await response.json()).error.code;
  };
  const publishText = (name: string, text: string) =>
    client.mcp(ana, "artifact_publish_text", {
      files: [{path: "index.html", text}],
      idempotencyKey: `quota-text-publication-${name}`,
      name,
    });
  const publish = async (name: string, content: string) => {
    const {body} = await publishNew(server, {...installation, apiToken: ana.token}, {
      accessSetting: "account_required",
      content,
      idempotencyKey: `quota-publication-${name}`,
      name,
    });
    return body.artifact;
  };

  test("OPS-014-F: a large plan, plans at the same time, and each other way to store a file stop at the quota", async () => {
    // No server of the storage accepts one file of this size.
    expect(await plan([declared("x", 1), {...declared("y", 1, "big.html"), size: 5 * 1024 ** 4}]))
      .toBe("INVALID_INPUT");
    expect(await plan([declared("a", 10_001)])).toBe("DATA_QUOTA_EXCEEDED");
    // The refused plan holds no space.
    const answers = await Promise.all(["b", "c", "d", "e"].map((letter) =>
      plan([declared(letter, 4_000)])));
    const accepted = answers.filter((answer) => answer === 201).length;
    expect(accepted).toBeLessThanOrEqual(2);
    expect(answers.filter((answer) => answer === "DATA_QUOTA_EXCEEDED"))
      .toHaveLength(4 - accepted);
  });

  test("OPS-014-B: files below the quota are stored, equal files count one time, and a full storage still takes changes without new files", async () => {
    const artifact = await publish("Report", "r".repeat(4_000));
    // The same file again needs no new space for its publication.
    await publish("Copy", "r".repeat(4_000));
    // The uploads of one hour use 8,000 bytes, so a third one waits.
    expect(await plan([declared("r", 4_000)])).toBe("DATA_QUOTA_EXCEEDED");
    expect((await publishText("Notes", "n".repeat(5_000))).isError).toBeFalsy();
    const refused = await publishText("More notes", "m".repeat(2_000));
    expect(refused.isError).toBe(true);
    const {error} = errorSchema.parse(refused.structured);
    expect(error.code).toBe("DATA_QUOTA_EXCEEDED");
    expect(error.message).toContain("can use 9.8 KiB");

    const generator = await client.mcp(ana, "artifact_generator_save", {
      artifactId: artifact.id,
      entryPath: "build.py",
      expectedCurrentVersionId: artifact.currentVersionId,
      files: [{path: "build.py", text: `# ${"g".repeat(2_000)}\n`}],
    });
    expect(errorSchema.parse(generator.structured).error.code).toBe("DATA_QUOTA_EXCEEDED");
    // A file that a page uploads uses the same storage.
    const declaredRuntime = await client.mcp(ana, "artifact_set_runtime", {
      artifactId: artifact.id,
      declaration: {capabilities: {files: {read: "member", write: "member"}}, version: 2},
      expectedCurrentVersionId: artifact.currentVersionId,
      idempotencyKey: "quota-declaration-of-files",
    });
    expect(declaredRuntime.isError).toBeFalsy();
    const files = `${server.baseUrl}/api/v1/artifacts/${artifact.id}/files`;
    const headers = {Authorization: `Bearer ${ana.token}`};
    const uploaded = await Promise.all([900, 1_001].map((size) =>
      fetch(files, {
        body: "f".repeat(size),
        headers: {...headers, "Content-Type": "text/plain", "X-File-Name": "file.txt"},
        method: "POST",
      })));
    expect(uploaded.filter(({ok}) => ok).length).toBeLessThanOrEqual(1);
    expect(uploaded[1]?.status).toBe(409);
    const list = await fetch(files, {headers});
    expect(await list.json()).toMatchObject({
      files: uploaded[0]?.ok === true ? [{size: 900}] : [],
    });
    // A new name is a change without a file.
    const renamed = await client.api(ana, "PUT", `/api/v1/artifacts/${artifact.id}/name`, {
      name: "Final report",
    });
    expect(renamed.ok).toBe(true);

    // Small files stop at the number of files.
    expect(await plan(
      Array.from({length: 6}, (_, index) => declared("s", 1, `${index}.html`)),
    )).toBe("DATA_QUOTA_EXCEEDED");
  });
});
