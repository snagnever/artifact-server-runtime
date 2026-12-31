import {describe, expect, test} from "vitest";

import {connectedAppName} from "../../apps/web/src/review/connected-app-name.js";
import {readAppName} from "../../src/core/ai-connections.js";

describe("ADM-052: the name of a connected app", () => {
  test.each([
    ["claude-code", "Claude Code"],
    ["claude-ai", "Claude"],
    ["Anthropic/ClaudeAI", "Claude"],
    ["codex-mcp-client", "Codex"],
    ["opencode", "OpenCode"],
    ["cursor-vscode", "Cursor"],
    ["Visual Studio Code", "VS Code"],
    ["openai-mcp", "ChatGPT"],
    ["my-agent", "my-agent"],
  ])("%s has the name %s on the screen", (app, name) => {
    expect(connectedAppName(app)).toBe(name);
  });

  test("the server keeps a visible name of at most 64 characters, and ignores its own tools", () => {
    expect(readAppName("  my\n agent\u200B ")).toBe("my agent");
    expect(readAppName("😀".repeat(80))).toBe("😀".repeat(64));
    expect(readAppName(" \u200B ")).toBeNull();
    expect(readAppName("artifact-server-doctor")).toBeNull();
  });
});
