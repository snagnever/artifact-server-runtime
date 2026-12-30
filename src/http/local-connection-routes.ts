import type {Hono} from "hono";

import {CapabilityUnavailable} from "../core/errors.js";
import {attachmentContentDisposition} from "./content-disposition.js";
import type {HttpEnvironment} from "./create-http-app.js";

const connectionRoute = "/api/v1/local-connection";

/** A program with its complete path, and its arguments. */
export interface LocalCommand {
  readonly args: readonly string[];
  readonly command: string;
}

/** How an AI app on the computer of the server connects to it. */
export interface LocalConnection {
  /** The program that an AI app starts. */
  readonly command: LocalCommand;
  /** Make the file that Claude Desktop installs with a double click. */
  readonly createClaudeDesktopInstaller: () => Promise<Uint8Array<ArrayBuffer>>;
}

/**
 * Add the routes for an AI app on the same computer. Only a server that a person
 * starts for their own computer has a connection. Every other server answers null,
 * because its paths are of no use to the person.
 */
export function registerLocalConnectionRoutes(
  app: Hono<HttpEnvironment>,
  connection: LocalConnection | undefined,
): void {
  app.get(connectionRoute, (context) => {
    context.header("Cache-Control", "private, no-store");
    return context.json({command: connection?.command ?? null});
  });

  app.get(`${connectionRoute}/claude-desktop`, async (context) => {
    if (connection === undefined) {
      throw new CapabilityUnavailable({
        message: "This server is not on your computer, so it has no installer.",
      });
    }
    return context.body(await connection.createClaudeDesktopInstaller(), 200, {
      "Cache-Control": "private, no-store",
      "Content-Disposition": attachmentContentDisposition("artifact-lib.mcpb"),
      // A type of its own keeps the name and stops a browser that opens ZIP files.
      "Content-Type": "application/octet-stream",
      "X-Content-Type-Options": "nosniff",
    });
  });
}
