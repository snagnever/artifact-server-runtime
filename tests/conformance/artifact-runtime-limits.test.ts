import {mkdtemp, rm, writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import path from "node:path";

import {afterAll, beforeAll, describe, expect, test} from "vitest";
import {z} from "zod";

import {defaultDocumentLimits} from "../../src/core/artifact-data.js";
import {ArtifactDataFixture, browserPerson, TestClock} from "../support/artifact-data.js";
import {
  type Actor,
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
import {runSourceCli} from "../support/source-cli.js";

const declaration = {
  data: {collections: {board: {read: "member", write: "member"}}, personal: true},
  version: 1,
};
const writesPerMinute = 5;
const installationBytes = 1_000;

// The MCP endpoint compares the end of a token with the real time, so the clock
// of the test is in the next hour.
const hour = new Date(Date.now() + 3_600_000).toISOString().slice(0, 13);
const at = (minute: number, second: string) =>
  `${hour}:${String(minute).padStart(2, "0")}:${second}Z`;

const failureSchema = z.object({
  error: z.object({
    code: z.string(),
    retryAfterSeconds: z.number().optional(),
  }).loose(),
});
const usageSchema = z.object({
  usage: z.object({documentBytes: z.number(), documentCount: z.number()}).loose(),
}).loose();

const route = (artifactId: string, documentId: string) =>
  `/api/v1/artifacts/${artifactId}/data/shared/board/${documentId}`;

describe("limits of document writes", () => {
  const clock = new TestClock(at(1, "30.500"));
  let installation: TestInstallation;
  let server: RunningTestServer;
  let client: RestrictedAccessClient;
  let owner: KeyActor;
  let member: KeyActor;
  let artifact: TestArtifact;
  let other: TestArtifact;
  let directory: string;

  beforeAll(async () => {
    directory = await mkdtemp(path.join(tmpdir(), "artifact-server-limits-"));
    installation = await createTestInstallation();
    server = await startTestServer(installation, {
      clock,
      documentLimits: {...defaultDocumentLimits, installationBytes, writesPerMinute},
    });
    client = await RestrictedAccessClient.start(server, installation);
    owner = await client.member("Ada", "ada@example.test");
    member = await client.member("Ben", "ben@example.test");
    const publish = async (name: string) => {
      const published = await client.publish(owner, installation, name, "account_required");
      const declared = await client.mcp(owner, "artifact_set_runtime", {
        artifactId: published.artifact.id,
        declaration,
        expectedCurrentVersionId: published.artifact.currentVersionId,
        idempotencyKey: `declare-for-limits-${name}`,
      });
      if (declared.isError) throw new Error("The declaration was refused.");
      return published.artifact;
    };
    artifact = await publish("board");
    other = await publish("other");
  });

  afterAll(async () => {
    await server.stop();
    await removeTestInstallation(installation);
    await rm(directory, {force: true, recursive: true});
  });

  const put = (actor: Actor, documentId: string, value = {}, artifactId = artifact.id) =>
    client.api(actor, "PUT", route(artifactId, documentId), {
      expectedRevision: 0,
      value,
    });

  const useMinute = async (actor: Actor) => {
    const results = await Promise.all(
      Array.from({length: writesPerMinute}, (_, index) =>
        put(actor, `${actor.id}-${index}`)),
    );
    return results.map(({status}) => status);
  };

  const usage = async (artifactId: string) =>
    usageSchema.parse(await (await client.api(
      owner,
      "GET",
      `/api/v1/artifacts/${artifactId}/runtime`,
    )).json()).usage;

  test("RTM-011-B: writes below the limits succeed, and after the end of the minute they succeed again on two servers", async () => {
    const ada = browserPerson("limits-ada");
    const first = await ArtifactDataFixture.start(
      ada,
      {installationBytes: 100, writesPerMinute: 2},
      undefined,
      clock,
    );
    try {
      const second = await first.replica(undefined, clock);
      await first.declare(ada, declaration);
      clock.set(at(3, "59.999"));
      expect(await first.set(ada, "board", "a", {})).toMatchObject({revision: 1});
      expect(await second.set(ada, "board", "b", {})).toMatchObject({revision: 2});
      expect(await second.set(ada, "board", "c", {})).toBe("DataRateLimited");
      expect(await first.set(ada, "board", "c", {})).toBe("DataRateLimited");
      clock.set(at(4, "00.000"));
      expect(await second.set(ada, "board", "c", {})).toMatchObject({revision: 3});
      expect(await first.set(ada, "board", "d", {})).toMatchObject({revision: 4});
      expect(await first.set(ada, "board", "e", {})).toBe("DataRateLimited");
    } finally {
      await first.close();
    }
  });

  test("RTM-011-F: every route and tool refuses a write above the rate with a retry time, another person can still write, and a write above the installation quota changes nothing", async () => {
    clock.set(at(10, "30.500"));
    expect(await useMinute(member)).toEqual([200, 200, 200, 200, 200]);
    const before = await usage(artifact.id);

    const address = {artifactId: artifact.id, collection: "board", documentId: "z", scope: "shared"};
    const {artifactId: _, ...place} = address;
    const write = {...place, expectedRevision: 0, op: "set", value: {}};
    const refused = await Promise.all([
      put(member, "z"),
      client.api(member, "PATCH", route(artifact.id, "z"), {expectedRevision: 0, value: {}}),
      client.api(member, "DELETE", route(artifact.id, `${member.id}-0`), {expectedRevision: 1}),
      client.api(member, "POST", `/api/v1/artifacts/${artifact.id}/data/batch`, {writes: [write]}),
    ]);
    const answers = await Promise.all(refused.map(async (response) => ({
      failure: failureSchema.parse(await response.json()).error,
      retryAfter: response.headers.get("Retry-After"),
      status: response.status,
    })));
    expect(answers).toEqual(answers.map(() => ({
      failure: {
        code: "DATA_RATE_LIMITED",
        message:
          "One person or service key can make 5 writes per minute in an artifact. Try again in 30 seconds.",
        retryAfterSeconds: 30,
      },
      retryAfter: "30",
      status: 429,
    })));

    const idempotencyKey = "limits-refused-0001";
    const tools = await Promise.all([
      client.mcp(member, "data_write", {...address, expectedRevision: 0, idempotencyKey, value: {}}),
      client.mcp(member, "data_delete", {...address, expectedRevision: 1}),
      client.mcp(member, "data_batch", {artifactId: artifact.id, idempotencyKey, writes: [write]}),
      client.mcp(member, "data_replace_text", {
        ...address,
        expectedRevision: 1,
        field: ["text"],
        idempotencyKey,
        newText: "b",
        oldText: "a",
      }),
    ]);
    expect(tools.map(({isError, structured}) => [
      isError,
      failureSchema.parse(structured).error.code,
      failureSchema.parse(structured).error.retryAfterSeconds,
    ])).toEqual(tools.map(() => [true, "DATA_RATE_LIMITED", 30]));
    expect(await usage(artifact.id)).toEqual(before);

    // Reads, the owner, and the other artifact do not use the count of the member.
    expect((await client.api(member, "GET", route(artifact.id, `${member.id}-0`))).status).toBe(200);
    expect((await put(owner, "from-the-owner")).status).toBe(200);
    expect((await put(member, "elsewhere", {}, other.id)).status).toBe(200);

    clock.set(at(11, "00.000"));
    const large = {text: "x".repeat(900)};
    expect((await put(owner, "large", large, other.id)).status).toBe(200);
    const full = {artifact: await usage(artifact.id), other: await usage(other.id)};
    const over = await put(owner, "over", large);
    expect(over.status).toBe(409);
    expect(failureSchema.parse(await over.json()).error).toMatchObject({
      code: "DATA_QUOTA_EXCEEDED",
      message:
        "The documents of all artifacts can use at most 1000 bytes. An operator can change this limit.",
    });
    expect({artifact: await usage(artifact.id), other: await usage(other.id)}).toEqual(full);
    expect((await client.api(owner, "GET", route(artifact.id, "over"))).status).toBe(404);
  });

  test("RTM-011: an import waits until the rate allows the next batch", async () => {
    clock.set(at(20, "59.000"));
    expect(await useMinute(owner)).toContain(200);
    await writeFile(path.join(directory, "imported.json"), "{}");
    const {exitCode, stderr, stdout} = await runSourceCli(
      ["data", "import", directory, "--artifact", artifact.id, "--collection", "board", "--server", server.baseUrl],
      owner.token,
      () => {clock.set(at(21, "00.000"));},
    );
    expect({exitCode, stderr}).toEqual({
      exitCode: 0,
      stderr:
        "The limit of writes per minute is reached. The import continues in 1 seconds.\n",
    });
    expect(JSON.parse(stdout)).toMatchObject({writtenDocuments: 1});
  }, 30_000);
});
