import {describe, expect, test} from "vitest";

import {connectionCommands, connectionPrompt} from "../../apps/web/src/review/connection-commands.js";
import {connectionName, maximumConnectionNameCharacters} from "../../src/core/connection-name.js";

describe("the name of a connection", () => {
  test.each([
    ["https://acme.artifactlib.com", "artifact-lib-acme"],
    ["https://artifacts.acme.com", "artifact-lib-acme"],
    ["https://artifactlib.com", "artifact-lib"],
    ["https://acme.artifactlib.localhost:8443", "artifact-lib-acme-8443"],
    ["https://acme.artifactlib.localhost:8444", "artifact-lib-acme-8444"],
    ["http://10.0.0.5:4000", "artifact-lib-10-0-0-5-4000"],
    ["http://[fd00::1]:4000", "artifact-lib-fd00-1-4000"],
    ["https://ACME.example.com/review", "artifact-lib-acme"],
  ])("%s has the name %s", (address, name) => {
    expect(connectionName(address)).toBe(name);
  });

  test("a long name is cut, and two long names with the same start stay different", () => {
    const names = ["north", "south"].map((team) =>
      connectionName(`https://international-shipping-${team}.example.com`));
    expect(new Set(names).size).toBe(2);
    for (const name of names) {
      expect(name.length).toBeLessThanOrEqual(maximumConnectionNameCharacters);
      expect(name).toMatch(/^artifact-lib-internatio-[a-z0-9]{4}$/u);
    }
  });
});

describe("the commands and links of a connection", () => {
  const origin = "https://acme.example.com";
  const commands = connectionCommands(origin);

  test("each link contains the name and the address", () => {
    const claude = new URL(commands.claudeLink ?? "");
    expect(claude.origin).toBe("https://claude.ai");
    expect(Object.fromEntries(claude.searchParams)).toEqual({
      connectorName: "artifact-lib-acme",
      connectorUrl: `${origin}/mcp`,
      modal: "add-custom-connector",
    });
    const cursor = new URL(commands.cursorLink);
    expect(cursor.searchParams.get("name")).toBe("artifact-lib-acme");
    expect(JSON.parse(atob(cursor.searchParams.get("config") ?? ""))).toEqual({url: `${origin}/mcp`});
    expect(JSON.parse(decodeURIComponent(commands.vscodeLink.replace("vscode:mcp/install?", ""))))
      .toEqual({name: "artifact-lib-acme", type: "http", url: `${origin}/mcp`});
  });

  test.each([
    "http://acme.example.com", "https://acme.example.com:8443", "https://acme.artifactlib.localhost",
    "https://intranet", "https://127.0.0.1",
  ])("Claude has no link for %s, because it cannot reach the address", (address) => {
    expect(connectionCommands(address).claudeLink).toBeNull();
  });

  test("the text for the AI has the commands of the app and asks for no secret", () => {
    const remote = connectionPrompt("claude-code", commands);
    expect(remote).toContain(commands.claudeCode.install);
    // Claude Code refuses this command without a terminal, so the person runs it.
    expect(remote).toContain(`Tell me to run this command in a terminal: ${commands.claudeCode.signIn}`);
    expect(remote).toContain("Do not ask me for a password or a key.");
    expect(connectionPrompt("vscode", commands)).toContain(commands.address);
    const local = connectionPrompt("codex", null);
    expect(local).toContain("artifactserver connect codex");
    expect(local).not.toContain("https://");
  });
});
