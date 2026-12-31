/** The names that the apps give to an MCP server, and the names that a person knows. */
const knownApps: readonly (readonly [RegExp, string])[] = [
  [/^claude-code\b/iu, "Claude Code"],
  [/claude/iu, "Claude"],
  [/^codex\b/iu, "Codex"],
  [/^opencode\b/iu, "OpenCode"],
  [/^cursor\b/iu, "Cursor"],
  [/^(?:visual studio code|vscode)\b/iu, "VS Code"],
  [/^(?:openai-mcp|chatgpt)\b/iu, "ChatGPT"],
];

/** Get the name to show for an app. An app that is not in the list keeps its own name. */
export function connectedAppName(app: string): string {
  return knownApps.find(([pattern]) => pattern.test(app))?.[1] ?? app;
}
