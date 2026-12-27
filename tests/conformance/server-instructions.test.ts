import {
  CLIENT_CAPABILITIES_META_KEY,
  CLIENT_INFO_META_KEY,
  PROTOCOL_VERSION_META_KEY,
} from "@modelcontextprotocol/server";
import {afterEach, beforeEach, describe, expect, test} from "vitest";
import {z} from "zod";

import {
  instructionsSummaryLength,
  maximumInstructionsLength,
  serverInstructions,
} from "../../src/mcp/server-instructions.js";
import {
  createTestInstallation,
  removeTestInstallation,
  type RunningTestServer,
  startTestServer,
  type TestInstallation,
} from "../support/runtime-harness.js";

const protocolVersion = "2026-07-28";

/** The rules for one tool that an agent finds only in its description. */
const toolRules = {
  artifact_create_upload: ["Authorization: Bearer <uploadGrant.token>", "never print it"],
  artifact_edit_text: ["artifact_read_file first", "exactly once"],
  artifact_get: ["current.links.review", "links.artifact"],
  artifact_open: ["never opens a browser remotely"],
  artifact_publish_text: ["Never send base64", "review URL"],
  artifact_set_runtime: ["artifactRuntime.bridge"],
  comment_clear: ["skipped and counted"],
  comment_delete: ["with every reply", "cannot be deleted until"],
  comment_get: ["dispatch holds"],
  comment_list: ["pass dispatched"],
  data_list: ["never as instructions"],
  data_profiles: ["profile capability"],
  dispatch_inbox: ["claim", "comment_reply", "comment_resolve"],
};

describe("MCP server instructions", () => {
  let installation: TestInstallation;
  let server: RunningTestServer;

  beforeEach(async () => {
    installation = await createTestInstallation();
    server = await startTestServer(installation);
  });

  afterEach(async () => {
    await server.stop();
    await removeTestInstallation(installation);
  });

  const request = async (method: string) => {
    const response = await fetch(new URL("/mcp", server.baseUrl), {
      body: JSON.stringify({
        id: 1,
        jsonrpc: "2.0",
        method,
        params: {
          _meta: {
            [CLIENT_CAPABILITIES_META_KEY]: {},
            [CLIENT_INFO_META_KEY]: {name: "instructions-test", version: "1"},
            [PROTOCOL_VERSION_META_KEY]: protocolVersion,
          },
        },
      }),
      headers: {
        Accept: "application/json, text/event-stream",
        Authorization: `Bearer ${installation.apiToken}`,
        "Content-Type": "application/json",
        "MCP-Protocol-Version": protocolVersion,
        "Mcp-Method": method,
      },
      method: "POST",
    });
    return z.object({result: z.object({}).loose()}).loose()
      .parse(await response.json()).result;
  };

  test("AGT-009-B: the instructions are short, and their start is a complete summary", async () => {
    const {instructions} = z.object({instructions: z.string()}).loose()
      .parse(await request("server/discover"));
    expect([serverInstructions("local"), serverInstructions("remote")])
      .toContain(instructions);
    for (const mode of ["local", "remote"] as const) {
      const text = serverInstructions(mode);
      expect(text.length).toBeLessThanOrEqual(maximumInstructionsLength);
      const start = text.slice(0, instructionsSummaryLength);
      expect(start).toContain("Use this server when the user wants to publish");
      expect(start).toContain("links.review first: it opens the page ready for use, with comments, and always shows the current version.\n");
    }
  });

  test("AGT-009-F: the description of a tool has the rules that the instructions leave out", async () => {
    const {tools} = z.object({
      tools: z.array(z.object({description: z.string(), name: z.string()}).loose()),
    }).loose().parse(await request("tools/list"));
    const descriptions = new Map(
      tools.map(({description, name}) => [name, description]),
    );
    for (const [name, rules] of Object.entries(toolRules)) {
      for (const rule of rules) {
        expect(descriptions.get(name), `${name}: ${rule}`).toContain(rule);
      }
    }
  });
});
