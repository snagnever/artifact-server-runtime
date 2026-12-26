import {createHash} from "node:crypto";

import {afterEach, beforeEach, describe, expect, test} from "vitest";
import {z} from "zod";

import {
  type Actor,
  errorSchema,
  type KeyActor,
  RestrictedAccessClient,
  type RequestBody,
  type TestArtifact,
} from "../support/restricted-access.js";
import {publishVersion} from "../support/publishing.js";
import {
  createTestInstallation,
  removeTestInstallation,
  type RunningTestServer,
  startTestServer,
  type TestInstallation,
} from "../support/runtime-harness.js";

const runtimeSchema = z.object({
  artifactId: z.string(),
  declaration: z.unknown(),
  declarationHash: z.string().nullable(),
}).strict();
const runtimeStateSchema = runtimeSchema.extend({
  consent: z.literal("not_required"),
  emailGranted: z.literal(false),
  projectFiles: z.null(),
  usage: z.object({
    documentBytes: z.number(),
    documentCount: z.number(),
    maximumDocumentBytes: z.number(),
    maximumDocumentCount: z.number(),
  }).strict(),
  viewer: z.object({manager: z.boolean(), visitorId: z.null()}).strict(),
}).strict();
const runtimeChangeSchema = runtimeSchema.extend({replayed: z.boolean()}).strict();
const artifactGetSchema = z.object({
  runtime: runtimeStateSchema.omit({
    artifactId: true,
    consent: true,
    emailGranted: true,
    viewer: true,
  }).strict(),
}).loose();
const actionPageSchema = z.object({
  actions: z.array(z.object({action: z.string()}).loose()),
}).loose();

/** The input omits `personal` and does not have its names in order. */
const votesDeclaration = {
  data: {
    collections: {
      votes: {read: "member", write: "author"},
      config: {write: "manager", read: "public"},
    },
  },
  version: 1,
};
const canonicalVotes =
  '{"data":{"collections":{"config":{"read":"public","write":"manager"},"votes":{"read":"member","write":"author"}},"personal":false},"version":1}';
const votesHash = createHash("sha256").update(canonicalVotes).digest("hex");
const notesDeclaration = {data: {collections: {}, personal: true}, version: 1};

/** The state of an artifact without documents, under the default limits. */
const unusedQuota = {
  documentBytes: 0,
  documentCount: 0,
  maximumDocumentBytes: 100 * 1024 * 1024,
  maximumDocumentCount: 25_000,
};

async function refusal(response: Response) {
  return {
    code: errorSchema.parse(await response.json()).error.code,
    status: response.status,
  };
}

describe("artifact runtime declaration", () => {
  let installation: TestInstallation;
  let server: RunningTestServer;
  let client: RestrictedAccessClient;
  let owner: KeyActor;
  let member: KeyActor;
  let artifact: TestArtifact;

  beforeEach(async () => {
    installation = await createTestInstallation();
    server = await startTestServer(installation);
    client = await RestrictedAccessClient.start(server, installation);
    owner = await client.member("Ada", "ada@example.test");
    member = await client.member("Ben", "ben@example.test");
    ({artifact} = await client.publish(owner, installation, "Poll", "account_required"));
  });

  afterEach(async () => {
    await server.stop();
    await removeTestInstallation(installation);
  });

  const setRuntime = (
    actor: Actor | null,
    declaration: RequestBody | null,
    options: {readonly idempotencyKey?: string; readonly versionId?: string} = {},
  ) => client.api(actor, "PUT", `/api/v1/artifacts/${artifact.id}/runtime`, {
    declaration,
    expectedCurrentVersionId: options.versionId ?? artifact.currentVersionId,
  }, options.idempotencyKey === undefined
    ? {}
    : {idempotencyKey: options.idempotencyKey});

  async function readRuntime(actor: Actor) {
    const response = await client.api(
      actor,
      "GET",
      `/api/v1/artifacts/${artifact.id}/runtime`,
    );
    expect(response.status).toBe(200);
    const {emailGranted: _emailGranted, projectFiles: _projectFiles, viewer: _viewer, ...runtime} = runtimeStateSchema.parse(await response.json());
    return runtime;
  }

  async function runtimeActionCount(): Promise<number> {
    const response = await client.api(
      owner,
      "GET",
      `/api/v1/artifacts/${artifact.id}/actions`,
    );
    return actionPageSchema.parse(await response.json()).actions
      .filter(({action}) => action === "change_runtime").length;
  }

  test("RTM-001-B: the owner's declaration keeps its hash across versions, a restore, and a restart, and an exact retry adds no action", async () => {
    expect(await readRuntime(owner)).toEqual({
      artifactId: artifact.id,
      consent: "not_required",
      declaration: null,
      declarationHash: null,
      usage: unusedQuota,
    });

    const stored = {
      artifactId: artifact.id,
      declaration: JSON.parse(canonicalVotes),
      declarationHash: votesHash,
    };
    const idempotencyKey = "runtime-declaration-http-001";
    const first = await setRuntime(owner, votesDeclaration, {idempotencyKey});
    expect(first.status).toBe(200);
    expect(runtimeChangeSchema.parse(await first.json()))
      .toEqual({...stored, replayed: false});
    const retry = await setRuntime(owner, votesDeclaration, {idempotencyKey});
    expect(retry.status).toBe(200);
    expect(runtimeChangeSchema.parse(await retry.json()))
      .toEqual({...stored, replayed: true});
    expect(await runtimeActionCount()).toBe(1);

    const second = await publishVersion(
      server,
      {...installation, apiToken: owner.token},
      {
        artifactId: artifact.id,
        content: "<!doctype html><title>Second</title>",
        expectedCurrentVersionId: artifact.currentVersionId,
        idempotencyKey: "runtime-second-version",
        projectId: artifact.projectId,
      },
    );
    expect(await readRuntime(member)).toEqual({
      ...stored,
      consent: "not_required",
      usage: unusedQuota,
    });
    const restored = await client.api(
      owner,
      "POST",
      `/api/v1/artifacts/${artifact.id}/restore`,
      {
        expectedCurrentVersionId: second.body.version.id,
        versionId: artifact.currentVersionId,
      },
    );
    expect(restored.status).toBe(200);
    expect(await readRuntime(owner)).toEqual({
      ...stored,
      consent: "not_required",
      usage: unusedQuota,
    });

    await server.stop();
    server = await startTestServer(installation);
    client = await RestrictedAccessClient.start(server, installation);
    expect(await readRuntime(owner)).toEqual({
      ...stored,
      consent: "not_required",
      usage: unusedQuota,
    });

    const mcpArguments = {
      artifactId: artifact.id,
      declaration: notesDeclaration,
      expectedCurrentVersionId: artifact.currentVersionId,
      idempotencyKey: "runtime-declaration-mcp-001",
    };
    const changed = await client.mcp(owner, "artifact_set_runtime", mcpArguments);
    expect(changed.isError).toBe(false);
    const change = runtimeChangeSchema.parse(changed.structured);
    expect(change).toMatchObject({declaration: notesDeclaration, replayed: false});
    expect(runtimeChangeSchema.parse(
      (await client.mcp(owner, "artifact_set_runtime", mcpArguments)).structured,
    )).toEqual({...change, replayed: true});
    const details = await client.mcp(member, "artifact_get", {artifactId: artifact.id});
    expect(artifactGetSchema.parse(details.structured).runtime).toEqual({
      declaration: change.declaration,
      declarationHash: change.declarationHash,
      projectFiles: null,
      usage: unusedQuota,
    });

    // The first key still returns its original result after the later change.
    const lateRetry = await setRuntime(owner, votesDeclaration, {idempotencyKey});
    expect(runtimeChangeSchema.parse(await lateRetry.json()))
      .toEqual({...stored, replayed: true});
    expect((await readRuntime(owner)).declarationHash).toBe(change.declarationHash);
    expect(await runtimeActionCount()).toBe(2);
    expect((await client.read(owner, artifact.id)).currentVersionId)
      .toBe(artifact.currentVersionId);
  });

  test("RTM-001-F: unauthorized, invalid, stale, and conflicting changes leave the declaration and history unchanged", async () => {
    const idempotencyKey = "runtime-declaration-accepted";
    expect((await setRuntime(owner, votesDeclaration, {idempotencyKey})).status).toBe(200);
    const before = await readRuntime(owner);
    const reader = await client.issueKey(null, "Reader", [
      "artifact:publish:any",
      "artifact:read",
    ]);

    const unauthorized = {code: "AUTHORIZATION_DENIED", status: 403};
    expect(await refusal(await setRuntime(member, notesDeclaration))).toEqual(unauthorized);
    expect(await refusal(await setRuntime(member, null))).toEqual(unauthorized);
    expect(await refusal(await setRuntime(reader, notesDeclaration))).toEqual(unauthorized);
    expect((await setRuntime(null, notesDeclaration)).status).toBe(401);
    expect((await client.mcp(member, "artifact_set_runtime", {
      artifactId: artifact.id,
      declaration: null,
      expectedCurrentVersionId: artifact.currentVersionId,
      idempotencyKey: "runtime-declaration-mcp-denied",
    })).isError).toBe(true);

    const access = {read: "member", write: "member"};
    const invalid: readonly RequestBody[] = [
      {},
      {...votesDeclaration, version: 3},
      {capabilities: {unknown: true}, version: 2},
      {...votesDeclaration, extra: true},
      {data: {}, version: 1},
      {data: {collections: {}, personal: "yes"}, version: 1},
      {data: {collections: {}, quota: 1}, version: 1},
      {data: {collections: {Votes: access}}, version: 1},
      {data: {collections: {["a".repeat(65)]: access}}, version: 1},
      {data: {collections: {votes: {read: "member"}}}, version: 1},
      {data: {collections: {votes: {...access, extra: true}}}, version: 1},
      {data: {collections: {votes: {read: "author", write: "member"}}}, version: 1},
      {data: {collections: {votes: {read: "member", write: "public"}}}, version: 1},
      {
        data: {
          collections: Object.fromEntries(
            Array.from({length: 51}, (_, index) => [`c${index}`, access]),
          ),
        },
        version: 1,
      },
    ];
    const answers = await Promise.all(
      invalid.map(async (declaration) => refusal(await setRuntime(owner, declaration))),
    );
    expect(answers).toEqual(invalid.map(() => ({
      code: "INVALID_RUNTIME_DECLARATION",
      status: 400,
    })));

    expect(await refusal(await setRuntime(owner, notesDeclaration, {versionId: "ver_stale"})))
      .toEqual({code: "ARTIFACT_MUTATION_CONFLICT", status: 409});
    expect(await refusal(await setRuntime(owner, notesDeclaration, {idempotencyKey})))
      .toEqual({code: "IDEMPOTENCY_CONFLICT", status: 409});
    expect((await setRuntime(owner, notesDeclaration, {idempotencyKey: "short"})).status)
      .toBe(422);

    expect(await readRuntime(owner)).toEqual(before);
    expect(await runtimeActionCount()).toBe(1);
  });

  test("an administrator and a service key that manages every artifact can change and remove a declaration", async () => {
    const service = await client.issueKey(null, "Release bot");
    expect((await setRuntime(client.administrator, votesDeclaration)).status).toBe(200);
    expect((await readRuntime(owner)).declarationHash).toBe(votesHash);
    const removed = await setRuntime(service, null);
    expect(removed.status).toBe(200);
    expect(runtimeChangeSchema.parse(await removed.json())).toEqual({
      artifactId: artifact.id,
      declaration: null,
      declarationHash: null,
      replayed: false,
    });
    expect((await readRuntime(owner)).declaration).toBeNull();
    expect(await runtimeActionCount()).toBe(2);
  });
});
