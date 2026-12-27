import {
  Client,
  StreamableHTTPClientTransport,
} from "@modelcontextprotocol/client";
import {InMemoryTransport, McpServer} from "@modelcontextprotocol/server";
import {afterEach, beforeEach, describe, expect, test} from "vitest";
import {z} from "zod";

import {openOutputSchema} from "../../src/mcp/open-output-schema.js";
import {
  createTestInstallation,
  removeTestInstallation,
  type RunningTestServer,
  startTestServer,
  type TestInstallation,
} from "../support/runtime-harness.js";

const toolListSchema = z.object({
  result: z.object({
    tools: z.array(z.object({
      name: z.string(),
      outputSchema: z.json().optional(),
    }).loose()),
  }).loose(),
}).loose();
const artifactListOutputSchema = z.object({
  properties: z.object({
    artifacts: z.object({
      items: z.object({
        properties: z.record(z.string(), z.json()),
        required: z.array(z.string()),
      }).loose(),
    }).loose(),
  }).loose(),
}).loose();

describe("MCP output schemas for a client with an older tool list", () => {
  let client: Client;
  let installation: TestInstallation;
  let server: RunningTestServer;

  beforeEach(async () => {
    installation = await createTestInstallation();
    server = await startTestServer(installation);
    client = new Client(
      {name: "older-list-client", version: "1"},
      {versionNegotiation: {mode: {pin: "2026-07-28"}}},
    );
    await client.connect(new StreamableHTTPClientTransport(
      new URL("/mcp", server.baseUrl),
      {
        fetch: async (url, init) => withoutDescriptionField(await fetch(url, init)),
        requestInit: {headers: {Authorization: `Bearer ${installation.apiToken}`}},
      },
    ));
  });

  afterEach(async () => {
    await client.close();
    await server.stop();
    await removeTestInstallation(installation);
  });

  test("MCP-022-B: a client with an older tool list accepts a result that has a new field", async () => {
    const {tools} = await client.listTools();
    const described = tools.filter((tool) => tool.outputSchema !== undefined);
    expect(described).not.toHaveLength(0);
    expect(
      described
        .filter((tool) =>
          JSON.stringify(tool.outputSchema).includes('"additionalProperties":false')
        )
        .map((tool) => tool.name),
    ).toEqual([]);
    const list = described.find((tool) => tool.name === "artifact_list");
    expect(
      artifactListOutputSchema.parse(list?.outputSchema)
        .properties.artifacts.items.properties,
    ).not.toHaveProperty("description");

    await client.callTool({
      arguments: {
        files: [{path: "index.html", text: "<!doctype html><title>Old</title>"}],
        idempotencyKey: "older-list-publish-0001",
        name: "Older list",
      },
      name: "artifact_publish_text",
    });
    const listed = await client.callTool({arguments: {}, name: "artifact_list"});

    expect(listed.structuredContent).toMatchObject({
      artifacts: [{description: null, name: "Older list"}],
    });
  });
});

/** Give the tool list of an older server, which has no artifact description. */
async function withoutDescriptionField(response: Response): Promise<Response> {
  const list = toolListSchema.safeParse(
    await response.clone().json().catch(() => null),
  );
  if (!list.success) return response;
  for (const tool of list.data.result.tools) {
    if (tool.name !== "artifact_list") continue;
    const outputSchema = artifactListOutputSchema.parse(tool.outputSchema);
    const {items} = outputSchema.properties.artifacts;
    delete items.properties["description"];
    items.required = items.required.filter((name) => name !== "description");
    Object.assign(tool, {outputSchema});
  }
  return Response.json(list.data, {
    headers: {"content-type": "application/json"},
    status: response.status,
  });
}

test("MCP-022-F: the server does not send a field that the tool does not declare", async () => {
  const server = new McpServer({name: "undeclared-field", version: "1"});
  server.registerTool(
    "read",
    {
      inputSchema: z.object({}).strict(),
      outputSchema: openOutputSchema(z.object({id: z.string()}).strict()),
    },
    () => {
      const structuredContent = {id: "one", secret: "private-value"};
      return {
        content: [{text: JSON.stringify(structuredContent), type: "text"}],
        structuredContent,
      };
    },
  );
  const client = new Client({name: "undeclared-field-client", version: "1"});
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await Promise.all([
    server.connect(serverTransport),
    client.connect(clientTransport),
  ]);

  const result = await client.callTool({arguments: {}, name: "read"});
  await client.close();

  expect(result.isError).toBe(true);
  expect(JSON.stringify(result)).not.toContain("private-value");
});
