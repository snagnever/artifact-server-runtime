import path from "node:path";
import {DatabaseSync} from "node:sqlite";

import {
  CLIENT_CAPABILITIES_META_KEY,
  CLIENT_INFO_META_KEY,
  PROTOCOL_VERSION_META_KEY,
} from "@modelcontextprotocol/server";
import {afterEach, beforeEach, describe, expect, test} from "vitest";
import {z} from "zod";

import {maximumConnectedApps} from "../../src/core/ai-connections.js";
import {signInAdministrator} from "../support/agent-dispatch.js";
import {
  createTestInstallation,
  removeTestInstallation,
  type RunningTestServer,
  startTestServer,
  type TestInstallation,
} from "../support/runtime-harness.js";

const modernProtocol = "2026-07-28";
const connectionsSchema = z.object({
  connections: z.array(z.object({
    app: z.string(),
    firstConnectedAt: z.iso.datetime(),
    lastConnectedAt: z.iso.datetime(),
  }).strict()),
}).strict();

describe("the AI apps that a person connected", () => {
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

  const send = (token: string, body: string, headers: Record<string, string> = {}) =>
    fetch(`${server.baseUrl}/mcp`, {
      body,
      headers: {
        Accept: "application/json, text/event-stream",
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
        ...headers,
      },
      method: "POST",
    });

  /** The first request of an app that uses the protocol of 2025. */
  const initialize = (token: string, name: string) =>
    send(token, JSON.stringify({
      id: 1,
      jsonrpc: "2.0",
      method: "initialize",
      params: {capabilities: {}, clientInfo: {name, version: "1"}, protocolVersion: "2025-06-18"},
    }));

  /** One request of an app that uses the modern protocol. */
  const discover = (token: string, name: string) =>
    send(token, JSON.stringify({
      id: 1,
      jsonrpc: "2.0",
      method: "server/discover",
      params: {
        _meta: {
          [CLIENT_CAPABILITIES_META_KEY]: {},
          [CLIENT_INFO_META_KEY]: {name, version: "1"},
          [PROTOCOL_VERSION_META_KEY]: modernProtocol,
        },
      },
    }), {"MCP-Protocol-Version": modernProtocol, "Mcp-Method": "server/discover"});

  const appsOf = async (headers: Record<string, string>): Promise<readonly string[]> => {
    const response = await fetch(`${server.baseUrl}/api/v1/ai-connections`, {headers});
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    return connectionsSchema.parse(await response.json()).connections
      .map(({app}) => app).toSorted();
  };

  test("ADM-052-B: each person sees the apps that used their account, for the two protocols and for a key", async () => {
    const cookies = await signInAdministrator(server, installation);
    const owner = {Cookie: cookies.header};
    expect(await appsOf(owner)).toEqual([]);

    // The local agent of the server uses the token of its owner.
    expect((await initialize(installation.apiToken, "claude-code")).status).toBe(200);
    expect((await discover(installation.apiToken, "opencode")).status).toBe(200);
    expect(await appsOf(owner)).toEqual(["claude-code", "opencode"]);

    const change = async (resource: string, body: Record<string, string | readonly string[]>) => {
      const response = await fetch(`${server.baseUrl}/api/v1/${resource}`, {
        body: JSON.stringify(body),
        headers: {
          "Content-Type": "application/json",
          Cookie: cookies.header,
          Origin: server.baseUrl,
          "Sec-Fetch-Mode": "cors",
          "Sec-Fetch-Site": "same-origin",
          "X-CSRF-Token": cookies.csrf,
        },
        method: "POST",
      });
      expect(response.status).toBe(201);
      return response.json();
    };
    const {member} = z.object({member: z.object({id: z.string()})}).parse(
      await change("members", {displayName: "Ada", email: "ada@example.test"}),
    );
    const issueKey = async (holder: {readonly memberId?: string}): Promise<string> =>
      z.object({token: z.string()}).parse(await change("api-keys", {
        capabilities: ["artifact:manage:any"],
        expiresAt: "2099-01-01T00:00:00.000Z",
        name: "Key",
        ...holder,
      })).token;

    const ada = await issueKey({memberId: member.id});
    expect((await initialize(ada, "codex-mcp-client")).status).toBe(200);
    expect(await appsOf({Authorization: `Bearer ${ada}`})).toEqual(["codex-mcp-client"]);
    expect(await appsOf(owner)).toEqual(["claude-code", "opencode"]);

    // The key of a service works for the person who issued it.
    expect((await initialize(await issueKey({}), "build-agent")).status).toBe(200);
    expect(await appsOf(owner)).toEqual(["build-agent", "claude-code", "opencode"]);
  });

  test("ADM-052-F: a refused request, a tool of the server, and too many names add nothing, and a failed write stops no request", async () => {
    const owner = {Cookie: (await signInAdministrator(server, installation)).header};
    expect((await fetch(`${server.baseUrl}/api/v1/ai-connections`)).status).toBe(401);
    expect((await initialize("invalid-token", "claude-code")).status).toBe(401);
    expect((await send(installation.apiToken, "{")).status).toBe(400);
    expect((await initialize(installation.apiToken, "artifact-server-doctor")).status).toBe(200);
    expect(await appsOf(owner)).toEqual([]);

    for (let index = 0; index <= maximumConnectedApps; index += 1) {
      // Each request waits, so that the last name is the one over the limit.
      // eslint-disable-next-line no-await-in-loop
      expect((await initialize(installation.apiToken, `app-${index}`)).status).toBe(200);
    }
    const apps = await appsOf(owner);
    expect(apps).toHaveLength(maximumConnectedApps);
    expect(apps).not.toContain(`app-${maximumConnectedApps}`);

    const database = new DatabaseSync(
      path.join(installation.dataDirectory, "artifact-server.db"),
    );
    database.exec("DROP TABLE ai_connections");
    database.close();
    expect((await initialize(installation.apiToken, "claude-code")).status).toBe(200);
  });
});
