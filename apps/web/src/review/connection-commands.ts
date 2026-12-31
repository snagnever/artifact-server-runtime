import {connectionName, pluginServerName} from "../../../../src/core/connection-name.js";

/*
 * The commands and links that connect an AI app to the address of this server.
 * They are the same as in `docs/mcp-clients.md`. They contain no secret.
 */

/** The apps that run commands, so they can also connect themselves. */
export type CommandApp = "claude-code" | "codex" | "opencode" | "cursor" | "vscode";

export interface ConnectionCommands {
  readonly address: string;
  readonly name: string;
  /** The link that opens Claude with the name and the address, or null when Claude cannot reach the address. */
  readonly claudeLink: string | null;
  readonly claudeCode: {readonly direct: string; readonly install: string; readonly signIn: string};
  readonly codex: {readonly add: string; readonly signIn: string};
  readonly cursorLink: string;
  readonly opencode: {readonly add: string; readonly signIn: string};
  readonly vscodeLink: string;
}

/** Claude connects from its own servers, which use only HTTPS on the default port. */
function claudeCanReach({hostname, port, protocol}: URL): boolean {
  return protocol === "https:" && port === "" && hostname.includes(".")
    && !hostname.endsWith(".localhost") && !hostname.startsWith("127.");
}

export function connectionCommands(origin: string): ConnectionCommands {
  const address = `${origin}/mcp`;
  const name = connectionName(origin);
  const claude = new URL("https://claude.ai/customize/connectors");
  claude.search = new URLSearchParams({
    connectorName: name,
    connectorUrl: address,
    modal: "add-custom-connector",
  }).toString();
  const cursor = new URLSearchParams({config: btoa(JSON.stringify({url: address})), name});
  const vscode = encodeURIComponent(JSON.stringify({name, type: "http", url: address}));
  return {
    address,
    claudeCode: {
      direct: `claude mcp add --scope user --transport http ${name} ${address}`,
      install: `claude plugin install ${name} --marketplace ${origin}/marketplace.json`,
      signIn: `claude mcp login "plugin:${name}:${pluginServerName}"`,
    },
    claudeLink: claudeCanReach(new URL(origin)) ? claude.href : null,
    codex: {add: `codex mcp add ${name} --url ${address}`, signIn: `codex mcp login ${name}`},
    cursorLink: `cursor://anysphere.cursor-deeplink/mcp/install?${cursor.toString()}`,
    name,
    opencode: {add: `opencode mcp add ${name} --url ${address}`, signIn: `opencode mcp auth ${name}`},
    vscodeLink: `vscode:mcp/install?${vscode}`,
  };
}

/** The names of the apps in the `skills` command. */
const skillAgents = {
  "claude-code": "claude-code",
  codex: "codex",
  cursor: "cursor",
  opencode: "opencode",
  vscode: "github-copilot",
} as const;

/** The step for the skill. The options answer each question of the command. */
function skillStep(app: CommandApp): string {
  return `Run this command to add the skill: npx -y skills add snagnever/artifactlib --skill artifact-server --global --agent ${skillAgents[app]} --yes`;
}

/** The work of the agent in each app. An agent reads it, so it stays in English. */
function remoteWork(app: CommandApp, commands: ConnectionCommands): readonly string[] {
  switch (app) {
    case "claude-code":
      return [
        `Run this command. It adds the connection and the skill: ${commands.claudeCode.install}`,
        `The sign-in needs a person at a terminal, so do not run it. Tell me to run this command in a terminal: ${commands.claudeCode.signIn}`,
      ];
    case "codex":
      return [
        `Run this command. It opens my browser, and I sign in there: ${commands.codex.add}`,
        `Only if it opened no sign-in, run this command: ${commands.codex.signIn}`,
        skillStep(app),
      ];
    case "opencode":
      return [
        `Run this command: ${commands.opencode.add}`,
        `Run this command. It opens my browser, and I sign in there: ${commands.opencode.signIn}`,
        skillStep(app),
      ];
    default:
      return [
        `Add an MCP server to my user configuration of this app, with the name ${commands.name}, the type http, and the URL ${commands.address}. Keep the other servers.`,
        skillStep(app),
        "Tell me where this app shows the sign-in of the MCP server.",
      ];
  }
}

const localClients = {"claude-code": "claude", codex: "codex", cursor: "cursor", vscode: "vscode"} as const;

function localWork(app: CommandApp): readonly string[] {
  return [
    `Run this command: ${app === "opencode"
      ? "opencode mcp add artifact-server -- artifactserver mcp"
      : `artifactserver connect ${localClients[app]}`}`,
    skillStep(app),
  ];
}

/** The message with which the person asks an AI to connect itself. */
export function connectionPrompt(app: CommandApp, commands: ConnectionCommands | null): string {
  const work = commands === null ? localWork(app) : remoteWork(app, commands);
  const address = commands === null ? "on this computer" : `at ${new URL(commands.address).origin}`;
  return [
    `Connect this app to Artifact Lib ${address}, the server that keeps my pages.`,
    "",
    ...work.map((step, index) => `${index + 1}. ${step}`),
    "",
    "Do not ask me for a password or a key. If a command fails, show me the error and stop.",
    "At the end, tell me to close this app and open it again.",
  ].join("\n");
}

/**
 * `artifactserver start` serves only the computer of the person, and it uses HTTP.
 * A service with HTTPS on `*.localhost` is a test of a remote server.
 */
export function onThisComputer({hostname, protocol}: Location): boolean {
  if (protocol !== "http:") return false;
  return hostname === "localhost" || hostname.endsWith(".localhost")
    || hostname === "[::1]" || hostname.startsWith("127.");
}

/** The name that a request to an AI uses for this server. The app of the person shows this name. */
export function serverNameInRequests(): string {
  return onThisComputer(window.location)
    ? "Artifact Server"
    : connectionName(window.location.origin);
}
