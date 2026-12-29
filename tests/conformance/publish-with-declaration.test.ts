import {createHash} from "node:crypto";

import {afterEach, beforeEach, describe, expect, test} from "vitest";
import {z} from "zod";

import {
  errorSchema,
  type KeyActor,
  type RequestBody,
  RestrictedAccessClient,
} from "../support/restricted-access.js";
import {
  createTestInstallation,
  removeTestInstallation,
  type RunningTestServer,
  startTestServer,
  type TestInstallation,
} from "../support/runtime-harness.js";

const publishedSchema = z.object({
  artifact: z.object({currentVersionId: z.string(), id: z.string()}).loose(),
  replayed: z.boolean(),
  runtimeDeclared: z.literal(true).optional(),
}).loose();
const planSchema = z.object({
  files: z.array(z.object({uploadUrl: z.url()}).loose()).length(1),
  uploadGrant: z.object({token: z.string()}).loose(),
  uploadId: z.string(),
}).loose();
const stateSchema = z.object({
  runtime: z.object({declaration: z.unknown(), declarationHash: z.string().nullable()}).loose(),
}).loose();
const listSchema = z.object({artifacts: z.array(z.unknown())}).loose();

const files = [{path: "index.html", text: "<!doctype html><title>List</title>"}];
const declarationOf = (write: string) => ({
  data: {collections: {items: {read: "member", write}}, personal: false},
  version: 1,
});
const declaration = declarationOf("member");

describe("publication with a declaration", () => {
  let installation: TestInstallation;
  let server: RunningTestServer;
  let client: RestrictedAccessClient;
  let ana: KeyActor;

  beforeEach(async () => {
    installation = await createTestInstallation();
    server = await startTestServer(installation);
    client = await RestrictedAccessClient.start(server, installation);
    ana = await client.member("Ana", "ana@example.com");
  });

  afterEach(async () => {
    await server.stop();
    await removeTestInstallation(installation);
  });

  const call = async (tool: string, input: RequestBody) => {
    const answer = await client.mcp(ana, tool, input);
    expect(answer).toMatchObject({isError: false});
    return answer.structured;
  };
  const publishText = async (input: RequestBody) =>
    publishedSchema.parse(await call("artifact_publish_text", {files, name: "List", ...input}));
  const refusal = async (input: RequestBody, actor = ana) => {
    const {isError, structured} = await client.mcp(actor, "artifact_publish_text", {
      files,
      idempotencyKey: crypto.randomUUID(),
      ...input,
    });
    expect(isError).toBe(true);
    return errorSchema.parse(structured).error.code;
  };
  const runtimeOf = async (artifactId: string) =>
    stateSchema.parse(await call("artifact_get", {artifactId})).runtime;

  const createUpload = async () => {
    const bytes = new TextEncoder().encode(files[0]?.text);
    const plan = planSchema.parse(await call("artifact_create_upload", {
      entryPath: "index.html",
      files: [{
        mediaType: "text/html",
        path: "index.html",
        sha256: createHash("sha256").update(bytes).digest("hex"),
        size: bytes.byteLength,
      }],
    }));
    const sent = await fetch(plan.files[0]?.uploadUrl ?? "", {
      body: bytes,
      headers: {authorization: `Bearer ${plan.uploadGrant.token}`},
      method: "PUT",
    });
    expect(sent.ok).toBe(true);
    return plan.uploadId;
  };

  test("AGT-019-B: one call publishes a page and its declaration, from text and from an upload", async () => {
    const input = {idempotencyKey: crypto.randomUUID(), runtime: declaration};
    const written = await publishText(input);
    const uploaded = publishedSchema.parse(await call("artifact_commit_upload", {
      idempotencyKey: crypto.randomUUID(),
      target: {kind: "new_artifact", name: "Uploaded list", runtime: declaration},
      uploadId: await createUpload(),
    }));
    await Promise.all([written, uploaded].map(async ({artifact, runtimeDeclared}) => {
      expect(runtimeDeclared).toBe(true);
      const artifactId = artifact.id;
      expect((await runtimeOf(artifactId)).declaration).toEqual(declaration);
      await call("data_write", {
        artifactId,
        collection: "items",
        documentId: "first",
        expectedRevision: 0,
        idempotencyKey: crypto.randomUUID(),
        scope: "shared",
        value: {name: "Rice"},
      });
    }));
    // A retry returns the same artifact, and a new version keeps the declaration.
    expect(await publishText(input)).toMatchObject({artifact: {id: written.artifact.id}, replayed: true});
    const plain = await publishText({idempotencyKey: crypto.randomUUID()});
    expect(plain.runtimeDeclared).toBeUndefined();
    expect((await runtimeOf(plain.artifact.id)).declaration).toBeNull();
    await call("artifact_publish_text", {
      artifactId: written.artifact.id,
      expectedCurrentVersionId: written.artifact.currentVersionId,
      files,
      idempotencyKey: crypto.randomUUID(),
    });
    expect((await runtimeOf(written.artifact.id)).declaration).toEqual(declaration);
  });

  test("AGT-019-F: a refused declaration publishes nothing, and a new version accepts none", async () => {
    const name = "Refused list";
    const nameless = {data: {collections: {Items: {read: "member", write: "member"}}}, version: 1};
    expect(await refusal({name, runtime: nameless})).toBe("INVALID_RUNTIME_DECLARATION");

    // This key creates artifacts, but it cannot manage them.
    const agent = await client.issueKey(null, "Publishing agent", ["artifact:create", "artifact:read"]);
    expect(await refusal({name, runtime: declaration}, agent)).toBe("AUTHORIZATION_DENIED");
    expect(listSchema.parse(await call("artifact_list", {query: name})).artifacts).toEqual([]);

    const idempotencyKey = crypto.randomUUID();
    const {artifact} = await publishText({idempotencyKey, runtime: declaration});
    expect(await refusal({idempotencyKey, name: "List", runtime: declarationOf("author")}))
      .toBe("IDEMPOTENCY_CONFLICT");
    expect(await refusal({
      artifactId: artifact.id,
      expectedCurrentVersionId: artifact.currentVersionId,
      runtime: declarationOf("author"),
    })).toBe("INVALID_INPUT");
    expect((await runtimeOf(artifact.id)).declaration).toEqual(declaration);
  });
});
