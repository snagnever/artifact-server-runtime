import {type CliInvocation, localMcpCommand} from "../cli/current-cli-invocation.js";
import type {WebAssetStore} from "../http/create-http-app.js";
import type {LocalConnection} from "../http/local-connection-routes.js";
import {createClaudeDesktopInstaller} from "./claude-desktop-installer.js";

/** Describe how an AI app on this computer starts the bridge to this data directory. */
export function createLocalConnection({dataDirectory, invocation, productVersion, webAssets}: {
  readonly dataDirectory: string;
  readonly invocation: CliInvocation;
  readonly productVersion: string;
  readonly webAssets: WebAssetStore;
}): LocalConnection {
  const command = localMcpCommand(invocation, dataDirectory);
  return {
    command,
    createClaudeDesktopInstaller: async () => {
      const icon = await webAssets.fetch("/claude-desktop-icon.png", "GET");
      return createClaudeDesktopInstaller({
        command,
        // The program is the last argument of the invocation. The arguments before it load it.
        entrypoint: invocation.prefixArguments.at(-1) ?? invocation.command,
        icon: icon === null ? null : new Uint8Array(await icon.arrayBuffer()),
        platform: process.platform,
        productVersion,
      });
    },
  };
}
