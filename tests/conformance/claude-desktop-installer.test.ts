import {readFile} from "node:fs/promises";
import path from "node:path";

import {unzipSync} from "fflate";
import {afterEach, beforeEach, describe, expect, test} from "vitest";
import {z} from "zod";

import type {CliInvocation} from "../../src/cli/current-cli-invocation.js";
import {
  apiHeaders,
  createTestInstallation,
  removeTestInstallation,
  type RunningTestServer,
  startTestServer,
  type TestInstallation,
} from "../support/runtime-harness.js";

const route = "/api/v1/local-connection";
const localInvocation: CliInvocation = {
  command: "/opt/artifact-server/node",
  prefixArguments: ["--import", "loader.mjs", "/opt/artifact-server/main.js"],
};
const iconBytes = readFile(path.resolve(
  import.meta.dirname,
  "../../apps/web/public/claude-desktop-icon.png",
));
const manifestSchema = z.object({
  author: z.object({name: z.string().min(1)}),
  compatibility: z.object({platforms: z.array(z.string())}),
  description: z.string().min(1),
  icon: z.literal("icon.png"),
  manifest_version: z.literal("0.3"),
  name: z.string().min(1),
  server: z.object({
    entry_point: z.string(),
    mcp_config: z.object({args: z.array(z.string()), command: z.string()}),
    type: z.literal("node"),
  }),
  version: z.string().regex(/^\d+\.\d+\.\d+/u),
});

describe("installer for Claude Desktop", () => {
  let installation: TestInstallation;
  let server: RunningTestServer;

  const read = (address: string) => fetch(new URL(address, server.baseUrl), {
    headers: apiHeaders(installation, "installer-read"),
  });

  beforeEach(async () => {
    installation = await createTestInstallation();
  });

  afterEach(async () => {
    await server.stop();
    await removeTestInstallation(installation);
  });

  test("ADM-046-B: a server on the computer of the person makes an MCP bundle with the paths of this computer and the icon", async () => {
    server = await startTestServer(installation, {
      localInvocation,
      webAssetsRoot: path.resolve(import.meta.dirname, "../../apps/web/public"),
    });
    const command = {
      args: [
        ...localInvocation.prefixArguments,
        "mcp",
        "--data",
        path.resolve(installation.dataDirectory),
      ],
      command: localInvocation.command,
    };
    expect(await (await read(route)).json()).toEqual({command});

    const download = await read(`${route}/claude-desktop`);
    expect(download.status).toBe(200);
    expect(download.headers.get("content-disposition")).toContain('filename="artifact-lib.mcpb"');
    expect(download.headers.get("content-type")).toBe("application/octet-stream");
    const files = unzipSync(new Uint8Array(await download.arrayBuffer()));
    const text = (name: string) => Buffer.from(files[name] ?? []).toString("utf8");

    const manifest = manifestSchema.parse(JSON.parse(text("manifest.json")));
    expect(manifest.compatibility.platforms).toEqual([process.platform]);
    expect(Object.keys(files)).toContain(manifest.server.entry_point);
    expect(manifest.server.mcp_config).toEqual({
      args: [`\${__dirname}/${manifest.server.entry_point}`],
      command: "node",
    });
    expect(JSON.parse(text("server/connection.json"))).toMatchObject({
      ...command,
      entrypoint: "/opt/artifact-server/main.js",
    });
    expect(Buffer.from(files["icon.png"] ?? []).equals(await iconBytes)).toBe(true);
  });

  test("ADM-046-F: a team server has no installer, a person without a login gets no path, and the installer contains no credential", async () => {
    server = await startTestServer(installation);
    expect(await (await read(route)).json()).toEqual({command: null});
    const absent = await read(`${route}/claude-desktop`);
    expect(absent.ok).toBe(false);
    expect(await absent.json()).toMatchObject({error: {code: "CAPABILITY_UNAVAILABLE"}});
    await server.stop();

    server = await startTestServer(installation, {localInvocation});
    const answers = await Promise.all([route, `${route}/claude-desktop`].map(async (address) => {
      const answer = await fetch(new URL(address, server.baseUrl));
      return {status: answer.status, text: await answer.text()};
    }));
    for (const {status, text} of answers) {
      expect(status).toBe(401);
      expect(text).not.toContain(installation.dataDirectory);
    }

    const installer = await (await read(`${route}/claude-desktop`)).text();
    expect(installer).toContain(installation.dataDirectory);
    expect(installer).not.toContain(installation.apiToken);
    expect(installer).not.toContain(installation.browserBootstrapToken);
  });
});
