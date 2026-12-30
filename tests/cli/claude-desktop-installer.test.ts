import {spawn} from "node:child_process";
import {randomInt} from "node:crypto";
import {mkdir, mkdtemp, readFile, rm, symlink, writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import path from "node:path";

import {Client} from "@modelcontextprotocol/client";
import {StdioClientTransport} from "@modelcontextprotocol/client/stdio";
import {unzipSync} from "fflate";
import {afterEach, beforeEach, describe, expect, test} from "vitest";
import {z} from "zod";

const repositoryRoot = path.resolve(import.meta.dirname, "../..");
const cliEntrypoint = path.join(repositoryRoot, "src/cli/main.ts");
const tsxExecutable = path.join(repositoryRoot, "node_modules/.bin/tsx");
const testTimeoutMilliseconds = 60_000;
const serviceRecordSchema = z.object({pid: z.number().int().positive()});
const connectionSchema = z.object({
  args: z.array(z.string()),
  command: z.string(),
  entrypoint: z.string(),
}).loose();

describe("start from Claude Desktop", {timeout: testTimeoutMilliseconds}, () => {
  let workspace: string;
  let dataDirectory: string;
  let stop: () => Promise<void>;
  let origin: string;

  beforeEach(async () => {
    workspace = await mkdtemp(path.join(tmpdir(), "artifact-server-desktop-"));
    dataDirectory = path.join(workspace, "data");
    ({origin, stop} = await startServer(dataDirectory));
  });

  afterEach(async () => {
    await stop();
    await rm(workspace, {force: true, recursive: true});
  });

  test("ADM-047-B: the installed file connects to the server that the person started, for each era of the protocol", async () => {
    const extension = await install();
    const started = await recordedPid();
    for (const mode of ["legacy", {pin: "2026-07-28"}] as const) {
      const client = new Client(
        {name: "claude-desktop-test", version: "0.0.0"},
        {versionNegotiation: {mode}},
      );
      // One client uses the server at a time, as in the app.
      // eslint-disable-next-line no-await-in-loop
      await client.connect(new StdioClientTransport({
        args: [path.join(extension, "server/index.js")],
        command: process.execPath,
        stderr: "ignore",
      }));
      // eslint-disable-next-line no-await-in-loop
      const {tools} = await client.listTools();
      expect(tools.map(({name}) => name)).toContain("artifact_list");
      // eslint-disable-next-line no-await-in-loop
      const listed = await client.callTool({arguments: {}, name: "artifact_list"});
      expect(listed.isError).not.toBe(true);
      // eslint-disable-next-line no-await-in-loop
      await client.close();
    }
    // A second server for the same data would give links to a different port.
    expect(await recordedPid()).toBe(started);
  });

  test("ADM-047-F: the installed file finds Node.js after an update moves it, and names the program that is absent", async () => {
    const extension = await install();
    const file = path.join(extension, "server/connection.json");
    const connection = connectionSchema.parse(JSON.parse(await readFile(file, "utf8")));
    const home = path.join(workspace, "home");
    await mkdir(path.join(home, ".volta/bin"), {recursive: true});
    await symlink(process.execPath, path.join(home, ".volta/bin/node"));
    await writeFile(file, JSON.stringify({
      ...connection,
      args: [...connection.args.slice(0, connection.args.indexOf("mcp")), "--version"],
      command: path.join(workspace, "old-version/node"),
    }));
    const moved = await launch(extension, home);
    expect(moved.stderr).toBe("");
    expect(moved.stdout).toMatch(/^\d+\.\d+\.\d+\n$/u);
    expect(moved.exitCode).toBe(0);

    const absent = path.join(workspace, "removed/main.js");
    await writeFile(file, JSON.stringify({...connection, entrypoint: absent}));
    const removed = await launch(extension, home);
    expect(removed.exitCode).toBe(1);
    expect(removed.stdout).toBe("");
    expect(removed.stderr).toContain(absent);
    expect(removed.stderr).toContain("download the installer again");
  });

  /** Download the installer and write its files, as Claude Desktop does. */
  async function install(): Promise<string> {
    const token = await readFile(path.join(dataDirectory, "local-api-token"), "utf8");
    const download = await fetch(new URL("/api/v1/local-connection/claude-desktop", origin), {
      headers: {Authorization: `Bearer ${token.trim()}`},
    });
    expect(download.status).toBe(200);
    const extension = path.join(workspace, "extension");
    const files = unzipSync(new Uint8Array(await download.arrayBuffer()));
    await Promise.all(Object.entries(files).map(async ([name, bytes]) => {
      const target = path.join(extension, name);
      await mkdir(path.dirname(target), {recursive: true});
      await writeFile(target, bytes);
    }));
    return extension;
  }

  async function recordedPid(): Promise<number> {
    const record = await readFile(path.join(dataDirectory, "local-service.json"), "utf8");
    return serviceRecordSchema.parse(JSON.parse(record)).pid;
  }
});

/** Start the server as a person does, without the option of the managed service. */
async function startServer(
  dataDirectory: string,
): Promise<{readonly origin: string; readonly stop: () => Promise<void>}> {
  const port = randomInt(20_000, 32_000);
  const child = spawn(
    tsxExecutable,
    [cliEntrypoint, "start", "--data", dataDirectory, "--port", String(port)],
    {cwd: repositoryRoot, stdio: ["ignore", "pipe", "ignore"]},
  );
  const closed = new Promise<void>((resolve) => {
    child.once("close", () => resolve());
  });
  await new Promise<void>((resolve, reject) => {
    child.stdout.on("data", (chunk: Buffer) => {
      if (chunk.toString("utf8").includes("Data directory:")) resolve();
    });
    child.once("error", reject);
    child.once("close", () => reject(new Error("The server stopped before it was ready.")));
  });
  return {
    origin: `http://127.0.0.1:${port}`,
    stop: async () => {
      child.kill("SIGTERM");
      await closed;
    },
  };
}

function launch(
  extension: string,
  home: string,
): Promise<{readonly exitCode: number | null; readonly stderr: string; readonly stdout: string}> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [path.join(extension, "server/index.js")], {
      env: {...process.env, HOME: home},
      stdio: ["pipe", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk: Buffer) => { stdout += chunk.toString("utf8"); });
    child.stderr.on("data", (chunk: Buffer) => { stderr += chunk.toString("utf8"); });
    child.once("error", reject);
    child.once("close", (exitCode) => resolve({exitCode, stderr, stdout}));
  });
}
