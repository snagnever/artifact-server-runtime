import {readdir, readFile} from "node:fs/promises";

import {Client, StreamableHTTPClientTransport} from "@modelcontextprotocol/client";
import {SkillsClient} from "@modelcontextprotocol/client/ext/skills";
import {afterEach, beforeEach, describe, expect, test} from "vitest";

import {
  createTestInstallation,
  removeTestInstallation,
  type RunningTestServer,
  startTestServer,
  type TestInstallation,
} from "../support/runtime-harness.js";

const skillRoot = new URL("../../skills/artifact-design/", import.meta.url);
const skillUri = "skill://artifact-design/SKILL.md";

describe("page guides as a skill over MCP", () => {
  let installation: TestInstallation;
  let server: RunningTestServer;
  let client: Client;

  beforeEach(async () => {
    installation = await createTestInstallation();
    server = await startTestServer(installation);
    client = new Client({name: "skills-test", version: "1"});
    await client.connect(new StreamableHTTPClientTransport(new URL("/mcp", server.baseUrl), {
      authProvider: {token: () => Promise.resolve(installation.apiToken)},
    }));
  });

  afterEach(async () => {
    await client.close();
    await server.stop();
    await removeTestInstallation(installation);
  });

  test("AGT-012-B: a client finds the skill and verifies each of its files", async () => {
    const skills = new SkillsClient(client);
    expect(skills.supported).toBe(true);
    const {skills: entries} = await skills.list();
    expect(entries.map(({uri}) => uri)).toEqual([skillUri]);
    const {skill} = await skills.get(skillUri);
    expect(skill.frontmatter.name).toBe("artifact-design");

    const paths = (await readdir(skillRoot, {recursive: true, withFileTypes: true}))
      .filter((entry) => entry.isFile())
      .map((entry) => `${entry.parentPath}/${entry.name}`.slice(skillRoot.pathname.length))
      .map((path) => path.replace(/^\/+/u, ""));
    expect(paths).toContain("LICENSE.txt");
    expect(skill.resources).toHaveLength(paths.length);
    await Promise.all(paths.map(async (path) => {
      const file = await skills.read(skill, path);
      expect(file.verified).toBe(true);
      expect(Buffer.from(file.bytes).toString("utf8"))
        .toBe(await readFile(new URL(path, skillRoot), "utf8"));
    }));
  });

  test("AGT-012-F: the server refuses unknown skills, unknown files, and unknown callers", async () => {
    const skills = new SkillsClient(client);
    await expect(skills.get("skill://other/SKILL.md")).rejects.toThrow(/skill/iu);
    await Promise.all([
      "skill://artifact-design/references/unknown.md",
      "skill://artifact-design/../../package.json",
      "skill://artifact-design/%2e%2e/package.json",
    ].map((uri) => expect(client.readResource({uri})).rejects.toThrow(/resource|not found/iu)));

    const anonymous = await fetch(new URL("/mcp", server.baseUrl), {
      body: JSON.stringify({id: 1, jsonrpc: "2.0", method: "skills/list", params: {}}),
      headers: {
        Accept: "application/json, text/event-stream",
        "Content-Type": "application/json",
      },
      method: "POST",
    });
    expect(anonymous.status).toBe(401);
    expect(await anonymous.text()).not.toContain("artifact-design");
  });
});
