import type {LocalCommand} from "../http/local-connection-routes.js";
import {createStoredZip, type StoredZipFile} from "./stored-zip.js";

const iconFile = "icon.png";
const launcherFile = "server/index.js";
const connectionFile = "server/connection.json";
/** The oldest Node.js that starts the server. `engines` in package.json has the same number. */
const oldestNodeMajor = 24;

/** The file that the launcher reads. */
interface Connection extends LocalCommand {
  readonly entrypoint: string;
  readonly oldestNodeMajor: number;
}

/** The fields of version 0.3 of an MCP bundle that this installer uses. */
interface Manifest {
  readonly author: {readonly name: string};
  readonly compatibility: {
    readonly platforms: readonly string[];
    readonly runtimes: {readonly node: string};
  };
  readonly description: string;
  readonly display_name: string;
  readonly homepage: string;
  icon?: string;
  readonly license: string;
  readonly manifest_version: string;
  readonly name: string;
  readonly server: {
    readonly entry_point: string;
    readonly mcp_config: {
      readonly args: readonly string[];
      readonly command: string;
      readonly env: Readonly<Record<string, string>>;
    };
    readonly type: string;
  };
  readonly tools_generated: boolean;
  readonly version: string;
}

/** The values of one installer for Claude Desktop. */
export interface ClaudeDesktopInstallerOptions {
  readonly command: LocalCommand;
  /** The command line program, which the launcher looks for before it starts it. */
  readonly entrypoint: string;
  /** The image that Claude Desktop shows, or null without one. */
  readonly icon: Uint8Array | null;
  readonly platform: NodeJS.Platform;
  readonly productVersion: string;
}

/**
 * Make the file that Claude Desktop installs with a double click. It is an MCP
 * bundle (`.mcpb`) with a small launcher, which starts the same local bridge as
 * `artifactserver connect`. It contains the paths of this computer and no credential,
 * so it works only for the person and the computer that it comes from.
 */
export function createClaudeDesktopInstaller(
  {command, entrypoint, icon, platform, productVersion}: ClaudeDesktopInstallerOptions,
): Uint8Array<ArrayBuffer> {
  const files: StoredZipFile[] = [
    {bytes: Buffer.from(launcherSource), path: launcherFile},
    {
      bytes: Buffer.from(jsonText({...command, entrypoint, oldestNodeMajor})),
      path: connectionFile,
    },
  ];
  const manifest: Manifest = {
    manifest_version: "0.3",
    name: "artifact-lib",
    display_name: "Artifact Lib",
    version: productVersion,
    description: "Publish pages from Claude to Artifact Lib on this computer, change them, and read your comments.",
    author: {name: "Artifact Lib"},
    homepage: "https://github.com/snagnever/artifactlib",
    server: {
      type: "node",
      entry_point: launcherFile,
      mcp_config: {
        command: "node",
        args: [`\${__dirname}/${launcherFile}`],
        env: {},
      },
    },
    tools_generated: true,
    license: "MIT OR Apache-2.0",
    compatibility: {platforms: [platform], runtimes: {node: ">=18.0.0"}},
  };
  if (icon !== null) {
    manifest.icon = iconFile;
    files.push({bytes: icon, path: iconFile});
  }
  return createStoredZip([
    {bytes: Buffer.from(jsonText(manifest)), path: "manifest.json"},
    ...files,
  ]);
}

function jsonText(value: Connection | Manifest): string {
  return `${JSON.stringify(value, null, 2)}\n`;
}

/**
 * The program that Claude Desktop runs in its own Node.js, which can be older than
 * the one that the server needs. So it starts the bridge in the Node.js of the
 * server. An update can move that Node.js, and then it looks in the usual places.
 * Claude Desktop gives the messages as streams and not as files, so the launcher
 * copies them.
 */
const launcherSource = String.raw`"use strict";

const {spawn, spawnSync} = require("node:child_process");
const {existsSync, readFileSync} = require("node:fs");
const {homedir} = require("node:os");
const path = require("node:path");

const {args, command, entrypoint, oldestNodeMajor} = JSON.parse(
  readFileSync(path.join(__dirname, "connection.json"), "utf8"),
);
const environment = {...process.env};
delete environment.ELECTRON_RUN_AS_NODE;

function stop(message) {
  process.stderr.write("Artifact Lib: " + message + "\n", () => process.exit(1));
}

function usualPlaces() {
  if (process.platform === "win32") {
    return [path.join(process.env.ProgramFiles || "C:\\Program Files", "nodejs", "node.exe")];
  }
  return [
    "/opt/homebrew/bin/node",
    "/usr/local/bin/node",
    path.join(homedir(), ".volta", "bin", "node"),
    "/usr/bin/node",
  ];
}

function isUsable(candidate) {
  if (!existsSync(candidate)) return false;
  const {stdout} = spawnSync(candidate, ["--version"], {encoding: "utf8", windowsHide: true});
  const version = /^v(\d+)\./u.exec(stdout || "");
  return version !== null && Number(version[1]) >= oldestNodeMajor;
}

function start(node) {
  const bridge = spawn(node, args, {
    env: environment,
    stdio: ["pipe", "pipe", "pipe"],
    windowsHide: true,
  });
  bridge.once("error", (error) => stop("The connection did not start. " + error.message));
  // A message that arrives after the end of the bridge has no reader.
  bridge.stdin.on("error", () => {});
  process.stdin.pipe(bridge.stdin);
  bridge.stdout.pipe(process.stdout, {end: false});
  bridge.stderr.pipe(process.stderr, {end: false});
  bridge.once("close", (code) => {
    process.stdout.write("", () => process.exit(code === null ? 1 : code));
  });
  for (const signal of ["SIGINT", "SIGTERM"]) {
    process.once(signal, () => bridge.kill(signal));
  }
}

const node = existsSync(command) ? command : usualPlaces().find(isUsable);
if (!existsSync(entrypoint)) {
  stop("The program is not at " + entrypoint
    + ". Open Settings, then Connect your AI, and download the installer again.");
} else if (node === undefined) {
  stop("Node.js " + oldestNodeMajor + " or later is not on this computer. Install it from nodejs.org.");
} else {
  start(node);
}
`;
