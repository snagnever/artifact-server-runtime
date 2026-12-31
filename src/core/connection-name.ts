/*
 * The name of this server in the configuration of an AI app. An app keeps one
 * server for each name, so each address needs its own name.
 */

/** The start of each name. A person finds the server by it in the list of an app. */
const prefix = "artifact-lib";

/**
 * The longest name. An app puts the name before each tool: Codex makes
 * `mcp__<name>__<tool>` of at most 64 characters, and the longest tool of this
 * server has 29.
 */
export const maximumConnectionNameCharacters = 28;

/**
 * The MCP server inside the plugin of Claude Code. It is short because Claude
 * Code puts the name of the plugin and this name before each tool.
 */
export const pluginServerName = "lib";

/** A host with only one of these names says nothing about the owner. */
const commonHostNames = new Set([
  "app", "artifact", "artifact-lib", "artifact-server", "artifactlib", "artifacts", "artifactserver", "www",
]);

const hashCharacters = 4;

/** A short value that makes two long names different. It is not a secret. */
function shortHash(text: string): string {
  let hash = 0x811c9dc5;
  for (const character of text) {
    hash = Math.imul(hash ^ (character.codePointAt(0) ?? 0), 0x01000193) >>> 0;
  }
  return hash.toString(36).padStart(hashCharacters, "0").slice(-hashCharacters);
}

function dashed(text: string): string {
  return text.replaceAll(/[^a-z0-9]+/gu, "-").replaceAll(/^-|-$/gu, "");
}

/** The part of a host that names its owner, or nothing for a host with only common names. */
function ownerName(hostname: string): string {
  if (hostname.startsWith("[") || /^[\d.]+$/u.test(hostname)) return hostname;
  const labels = hostname.split(".").filter((label) => label !== "");
  const names = labels.length > 1 ? labels.slice(0, -1) : labels;
  return names.find((label) => !commonHostNames.has(label)) ?? "";
}

/** Get the name for the address of a server, such as `artifact-lib-acme` for `https://acme.example.com`. */
export function connectionName(address: string): string {
  const {hostname, port} = new URL(address);
  const suffix = dashed(`${ownerName(hostname)}-${port}`);
  if (suffix === "") return prefix;
  const available = maximumConnectionNameCharacters - prefix.length - 1;
  if (suffix.length <= available) return `${prefix}-${suffix}`;
  const start = dashed(suffix.slice(0, available - hashCharacters - 1));
  return `${prefix}-${start}-${shortHash(suffix)}`;
}
