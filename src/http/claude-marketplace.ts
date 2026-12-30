import {connectionName, pluginServerName} from "../core/connection-name.js";

/** The public repository that has the skill. Claude Code downloads it from there. */
const skillRepository = "https://github.com/snagnever/artifactlib.git";

/**
 * The marketplace that Claude Code reads to install the connection to this
 * server and the skill with one command. It has the public address of the
 * server and no data of a person, so it needs no session.
 */
export function claudeMarketplace(applicationOrigin: string) {
  const name = connectionName(applicationOrigin);
  return {
    name,
    owner: {name: "Artifact Lib"},
    plugins: [{
      description: `Publish, change, and review pages on ${new URL(applicationOrigin).host}.`,
      mcpServers: {
        [pluginServerName]: {type: "http", url: new URL("/mcp", applicationOrigin).href},
      },
      name,
      skills: ["./"],
      source: {path: "skills/artifact-server", source: "git-subdir", url: skillRepository},
      // The skill directory has no plugin manifest, so this entry is the complete plugin.
      strict: false,
    }],
  };
}
