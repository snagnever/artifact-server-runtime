import {
  Client,
  StreamableHTTPClientTransport,
} from "@modelcontextprotocol/client";
import {afterEach, beforeEach, describe, expect, test} from "vitest";
import {z} from "zod";

import type {RequestBody} from "../support/restricted-access.js";
import {
  createTestInstallation,
  removeTestInstallation,
  type RunningTestServer,
  startTestServer,
  type TestInstallation,
} from "../support/runtime-harness.js";

const callResultSchema = z.object({
  content: z.array(z.object({text: z.string(), type: z.literal("text")})),
  isError: z.boolean().optional(),
  structuredContent: z.unknown(),
});
const publishedSchema = z.object({
  artifact: z.object({currentVersionId: z.string(), id: z.string()}),
  links: z.object({review: z.url()}),
});
const declaredSchema = z.object({artifactId: z.string()});
const writtenSchema = z.object({revision: z.number()});
const documentSchema = z.object({
  document: z.object({
    revision: z.number(),
    value: z.object({text: z.string()}),
  }),
});
const capabilitiesSchema = z.object({
  publishing: z.object({workflow: z.array(z.string())}),
});

describe("MCP results for a client that reads only text", () => {
  let client: Client;
  let installation: TestInstallation;
  let server: RunningTestServer;

  beforeEach(async () => {
    installation = await createTestInstallation();
    server = await startTestServer(installation);
    client = new Client({name: "text-only-client", version: "1"});
    await client.connect(new StreamableHTTPClientTransport(
      new URL("/mcp", server.baseUrl),
      {requestInit: {headers: {Authorization: `Bearer ${installation.apiToken}`}}},
    ));
  });

  afterEach(async () => {
    await client.close();
    await server.stop();
    await removeTestInstallation(installation);
  });

  const call = async (name: string, input: RequestBody) =>
    callResultSchema.parse(await client.callTool({arguments: input, name}));

  /** Call a tool and return only the value in the text of its result. */
  const readText = async <Value>(
    name: string,
    input: RequestBody,
    schema: z.ZodType<Value>,
  ): Promise<Value> => {
    const result = await call(name, input);
    expect(result.isError ?? false).toBe(false);
    const text = result.content.at(-1)?.text ?? "";
    expect(JSON.parse(text)).toEqual(result.structuredContent);
    return schema.parse(JSON.parse(text));
  };

  const publish = async () => readText("artifact_publish_text", {
    files: [{path: "index.html", text: "<!doctype html><title>Text</title>"}],
    idempotencyKey: "text-only-publish-0001",
    name: "Text only",
  }, publishedSchema);

  test("MCP-021-B: an agent publishes, writes a document, and reads it with only the text of each result", async () => {
    const published = await publish();
    const artifactId = published.artifact.id;
    await readText("artifact_set_runtime", {
      artifactId,
      declaration: {
        data: {collections: {notes: {read: "member", write: "member"}}},
        version: 1,
      },
      expectedCurrentVersionId: published.artifact.currentVersionId,
      idempotencyKey: "text-only-declare-0001",
    }, declaredSchema);
    const document = {
      artifactId,
      collection: "notes",
      documentId: "first",
      scope: "shared",
    };
    const written = await readText("data_write", {
      ...document,
      expectedRevision: 0,
      idempotencyKey: "text-only-write-0001",
      value: {text: "ação"},
    }, writtenSchema);

    expect(await readText("data_get", document, documentSchema)).toEqual({
      document: {revision: written.revision, value: {text: "ação"}},
    });
    const {publishing} = await readText(
      "artifact_capabilities",
      {},
      capabilitiesSchema,
    );
    expect(publishing.workflow).not.toHaveLength(0);

    const repeated = await call("artifact_publish_text", {
      files: [{path: "index.html", text: "<!doctype html><title>Text</title>"}],
      idempotencyKey: "text-only-publish-0001",
      name: "Text only",
    });
    expect(repeated.content).toHaveLength(2);
    expect(repeated.content[0]?.text).toContain(
      `Review and comment: ${published.links.review}`,
    );
  });

  test("MCP-021-F: a failed call gives its code and message in the text", async () => {
    const {artifact} = await publish();
    const failed = await call("data_get", {
      artifactId: artifact.id,
      collection: "notes",
      documentId: "absent",
      scope: "shared",
    });
    const {error} = z.object({
      error: z.object({code: z.string(), message: z.string()}).loose(),
    }).parse(failed.structuredContent);

    expect(failed.isError).toBe(true);
    expect(failed.content).toEqual([
      {text: `${error.code}: ${error.message}`, type: "text"},
    ]);
  });
});
