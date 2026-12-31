import {afterEach, beforeEach, describe, expect, test} from "vitest";

import {
  createTestInstallation,
  removeTestInstallation,
  type RunningTestServer,
  startTestServer,
  type TestInstallation,
} from "../support/runtime-harness.js";

describe("the marketplace of a server for Claude Code", () => {
  let installation: TestInstallation;
  const servers: RunningTestServer[] = [];

  beforeEach(async () => {
    installation = await createTestInstallation();
  });

  afterEach(async () => {
    await Promise.all(servers.splice(0).map((server) => server.stop()));
    await removeTestInstallation(installation);
  });

  const start = async (applicationOrigin?: string): Promise<RunningTestServer> => {
    const server = await startTestServer(
      installation,
      applicationOrigin === undefined ? {} : {applicationOrigin},
    );
    servers.push(server);
    return server;
  };

  test("ADM-051-B: a request without a session gets the connection of the public address and the skill", async () => {
    const server = await start("https://acme.example.test");
    const response = await fetch(`${server.baseUrl}/marketplace.json`);
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("application/json");
    expect(await response.json()).toMatchObject({
      name: "artifact-lib-acme",
      plugins: [{
        mcpServers: {lib: {type: "http", url: "https://acme.example.test/mcp"}},
        name: "artifact-lib-acme",
        skills: ["./"],
        source: {path: "skills/artifact-server", source: "git-subdir"},
      }],
    });
  });

  test("ADM-051-F: a header does not change the address, and a server without a public address has no marketplace", async () => {
    const server = await start("https://acme.example.test");
    const response = await fetch(`${server.baseUrl}/marketplace.json`, {
      headers: {"x-forwarded-host": "other.example.test", "x-forwarded-proto": "https"},
    });
    const body = await response.text();
    expect(body).toContain("https://acme.example.test/mcp");
    expect(body).not.toContain("other.example.test");
    expect(body).not.toContain(installation.apiToken);

    await servers.splice(0)[0]?.stop();
    const local = await start();
    expect((await fetch(`${local.baseUrl}/marketplace.json`)).status).toBe(404);
  });
});
