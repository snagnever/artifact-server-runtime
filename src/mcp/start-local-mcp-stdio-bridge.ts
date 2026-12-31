import {
  Client,
  StreamableHTTPClientTransport,
} from "@modelcontextprotocol/client";
import {
  Server,
  type Implementation,
  type ServerCapabilities,
} from "@modelcontextprotocol/server";
import {serveStdio, type StdioServerHandle} from "@modelcontextprotocol/server/stdio";
import {z} from "zod";

import type {CliInvocation} from "../cli/current-cli-invocation.js";
import {ensureManagedLocalService} from "../cli/local-service-manager.js";
import {bridgedAppHeader} from "../core/ai-connections.js";
import {readLocalApiCredential} from "../local/local-credentials.js";
import {metadataAppNameSchema} from "./connected-app-name.js";

const modernProtocolRevision = "2026-07-28";
const forwardedResultSchema = z.object({
  _meta: z.record(z.string(), z.unknown()).optional(),
}).loose();

/** Values needed to expose the existing local HTTP MCP endpoint over stdio. */
export interface LocalMcpStdioBridgeOptions {
  readonly dataDirectory: string;
  readonly invocation: CliInvocation;
  readonly productVersion: string;
}

/** Start a dual-era stdio bridge to the single managed local service. */
export function startLocalMcpStdioBridge(
  options: LocalMcpStdioBridgeOptions,
): StdioServerHandle {
  return serveStdio(
    async () => createForwardingServer(options),
    {
      legacy: "serve",
      maxSubscriptions: 0,
      onerror: () => {
        console.error("Artifact Server MCP bridge error.");
      },
    },
  );
}

async function createForwardingServer(
  options: LocalMcpStdioBridgeOptions,
): Promise<Server> {
  const service = await ensureManagedLocalService(
    options.dataDirectory,
    options.invocation,
  );
  const client = new Client(
    {name: "artifact-server-local-bridge", version: options.productVersion},
    {versionNegotiation: {mode: {pin: modernProtocolRevision}}},
  );
  // The app gives its name after this connection starts. One bridge has one app.
  let appName: string | undefined;
  const transport = new StreamableHTTPClientTransport(
    new URL("/mcp", service.origin),
    {
      authProvider: {
        token: () => readLocalApiCredential(options.dataDirectory),
      },
      fetch: (url, init) => {
        const headers = new Headers(init?.headers);
        if (appName !== undefined) headers.set(bridgedAppHeader, encodeURIComponent(appName));
        return fetch(url, {...init, headers});
      },
    },
  );
  try {
    await client.connect(transport);
  } catch (error) {
    await client.close();
    throw error;
  }

  const serverInformation = client.getServerVersion() ?? {
    name: "artifact-server",
    version: options.productVersion,
  };
  const capabilities = client.getServerCapabilities() ?? emptyCapabilities;
  const instructions = client.getInstructions();
  const server = new LocalForwardingServer(
    serverInformation,
    capabilities,
    instructions,
    client,
  );
  server.fallbackRequestHandler = (request, {mcpReq}) => {
    // An app of the 2025 protocol gives its name only when it starts.
    appName = metadataAppNameSchema.safeParse(mcpReq.envelope).data
      ?? server.getClientVersion()?.name;
    return client.request(request, forwardedResultSchema);
  };
  server.fallbackNotificationHandler = (notification) =>
    client.notification(notification);
  return server;
}

const emptyCapabilities: ServerCapabilities = {};

class LocalForwardingServer extends Server {
  readonly #downstream: Client;

  constructor(
    information: Implementation,
    capabilities: ServerCapabilities,
    instructions: string | undefined,
    downstream: Client,
  ) {
    super(
      information,
      instructions === undefined
        ? {capabilities}
        : {capabilities, instructions},
    );
    this.#downstream = downstream;
  }

  override async close(): Promise<void> {
    try {
      await super.close();
    } finally {
      await this.#downstream.close();
    }
  }
}
