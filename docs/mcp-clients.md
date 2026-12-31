# Connect each AI app

This guide connects Claude Code, Codex, OpenCode, Claude, Cursor, VS Code, and ChatGPT to Artifact Server. **Settings → Connect your AI** in Review has the steps for each app, with the address of your server. For the tools and the rules of the connection, see [Connect AI agents with MCP](./mcp.md).

Each app has two ways to connect:

- **Local bridge:** the app starts `artifactserver mcp` on your computer. The bridge starts the local server and uses its private credential. The local server continues after the app closes, so the review links stay open. You need Node.js 24 and the `artifactserver` command.
- **Remote server:** the app sends requests to `https://artifacts.example.com/mcp`. Use browser sign-in if the server offers it. Otherwise, an administrator issues an API key under **Settings → API keys**.

## The name of the connection

An app keeps one server for each name. The local bridge has the name `artifact-server`. A remote server has a name that comes from its address, so a person can connect the same app to more than one server or workspace:

| Address | Name |
| --- | --- |
| `https://acme.example.com` | `artifact-lib-acme` |
| `https://artifacts.example.com` | `artifact-lib-example` |
| `https://acme.example.com:8443` | `artifact-lib-acme-8443` |

**Settings → Connect your AI** shows the name in each command and link. The examples in this guide use `artifact-lib-example`. A connection from before this rule keeps its name and continues to operate.

## Test status

The test date is 2026-12-26. In each test, the app published a page, declared its data, wrote a document, and read the document.

With a simulated model on Linux, which covers the connection and the results but not the choices of a real model:

| App | Version | Local bridge | Remote server with an API key |
| --- | --- | --- | --- |
| Claude Code | 2.1.358 | Passed | Passed |
| Codex CLI | 0.180.0 | Passed | Passed |
| OpenCode 1 | 1.19.6 | Passed | Passed |
| OpenCode 2 | 2.6.7 | Passed | Passed |

With a real model on macOS, through the local bridge:

| App | Version | Tools | Page in Chrome |
| --- | --- | --- | --- |
| Claude Code | 2.1.353 | Passed | Showed the document |
| Codex CLI | 0.154.0 | Passed | Did not show the document, because of an error in the script that the model wrote |
| OpenCode 2 | 2.6.7 | Passed | Showed the document |
| Claude Desktop, Code tab | 20.3155.1 | Passed | Showed the document |

On 2026-12-30, Claude Code 2.1.358, Codex 0.180.0, and OpenCode 1.19.6 on Linux connected with the browser sign-in commands of this guide. A small test server gave the sign-in, and a script opened the page in place of a person. In Claude Code, the plugin came from the public repository.

Not tested: a remote server with Claude Desktop, and Windows. The remote server of the test used HTTP on the same computer. The instructions for a remote server in Claude Desktop come from its public documentation.

## After an update of the server

An app can keep the tool list that it read when it connected. After you update Artifact Server, close the app completely and open it again. If you do not, the app does not show new tools, and it can use old descriptions.

If the kept list comes from an older server version, Claude Desktop can also reject a correct result with the message `Structured content does not match the tool's output schema` or `must NOT have additional properties`. The operation on the server is complete in that case. Do not publish again. Restart the app, and then use `artifact_list` to find the artifact.

## Claude Code

Local bridge:

```sh
artifactserver connect claude
```

Remote server with browser sign-in. The first command installs a plugin with the connection and the [Artifact Server skill](./mcp.md#install-the-artifact-server-skill), and the second one opens the browser:

```sh
claude plugin install artifact-lib-example --marketplace https://artifacts.example.com/marketplace.json
claude mcp login "plugin:artifact-lib-example:lib"
```

Run the second command yourself in a terminal: Claude Code cannot run it for you. Then close Claude Code and open it again. The first command needs Claude Code 2.1.292 or later, `git`, and access to GitHub, because Claude Code downloads the skill from the public repository. Without them, add only the connection, and then sign in with `/mcp`:

```sh
claude mcp add --scope user --transport http artifact-lib-example https://artifacts.example.com/mcp
```

To remove the plugin, use `claude plugin uninstall artifact-lib-example`.

Remote server with an API key. Set the environment variable `ARTIFACT_SERVER_API_KEY` first. The single quotes keep the name of the variable, not the key, in the configuration:

```sh
claude mcp add --scope user --transport http artifact-lib-example https://artifacts.example.com/mcp \
  --header 'Authorization: Bearer ${ARTIFACT_SERVER_API_KEY}'
```

Limits:

- Claude Code first gives the model only the names of the tools. The model loads each tool with a search before the first call.
- For a tool with structured content, the model gets only that content. It does not see the notice about queued review work, which is a separate text. Ask the agent to call `dispatch_inbox`, or use the [channel bridge](../integrations/claude-channel/README.md).
- In `claude -p`, permit the tools with `--allowedTools "mcp__artifact-server__*"`. For the plugin, use `"mcp__plugin_artifact-lib-example_lib__*"`.
- Claude Code 2.1.331 and later can show the page guides as the skill `artifact-server:artifact-design`. It does not show skills of an MCP server in `claude -p`. For the other conditions, see [where MCP skills are supported](https://code.claude.com/docs/en/mcp#requirements-for-skills-from-mcp-servers).

## Codex

Local bridge:

```sh
artifactserver connect codex
```

Remote server with an API key:

```sh
codex mcp add artifact-lib-example --url https://artifacts.example.com/mcp \
  --bearer-token-env-var ARTIFACT_SERVER_API_KEY
```

If the server offers browser sign-in, omit the last option. The command then opens the browser. If it does not, use `codex mcp login artifact-lib-example`.

Limits:

- `codex exec` waits only 1 second for an optional MCP server. The bridge took about 0.9 seconds to start in the test, and Codex then started without the tools. For `codex exec`, add `required = true` to `[mcp_servers.artifact-server]` in `~/.codex/config.toml`.
- `codex exec` cannot ask for an approval. It cancels a tool that can replace or delete data, such as `data_write`. To permit all the tools of this server, add `default_tools_approval_mode = "approve"` to the same section. This also permits `artifact_delete`, so set it only for work that you trust.
- The model finds the tools with a search that returns 8 tools by default. If it does not find a tool, give it the exact name, such as `data_get`.
- As in Claude Code, the model does not see the notice about queued review work.

## OpenCode

`artifactserver connect` does not support OpenCode. Use the command of OpenCode. It writes the configuration format of the installed version. In OpenCode 2, add `--global` after the name, or the command writes to the project in the current directory. If its background service already runs, use `opencode service restart` afterwards.

Local bridge:

```sh
opencode mcp add artifact-server -- artifactserver mcp
```

Remote server with an API key:

```sh
opencode mcp add artifact-lib-example --url https://artifacts.example.com/mcp \
  --header 'Authorization=Bearer {env:ARTIFACT_SERVER_API_KEY}'
```

If the server offers browser sign-in, omit `--header` and use `opencode mcp auth artifact-lib-example`. To examine the connection, use `opencode mcp list`.

Limits:

- OpenCode 1 gives the model the description of every tool in each request, about 110,000 characters. To hide tools that you do not use, set them to `false` in `opencode.json`:

  ```json
  {
    "tools": {
      "artifact-server_project_git_*": false,
      "artifact-server_folder_*": false
    }
  }
  ```

- OpenCode 2 uses Code Mode: the model writes a short script that calls the tools and gets the structured content. In one script, the model can publish, declare the data, and write a document.
- OpenCode 1 gives the model only the text of a result. Artifact Server puts the complete data in that text. An older server gives the IDs of a publication only inside its links, and it does not give the complete result of `artifact_capabilities`. Update the server if the agent cannot find an ID.
- The [OpenCode extension](../integrations/opencode/README.md) sends review comments to a session. It is separate from this connection.

## Cursor and VS Code

Local bridge:

```sh
artifactserver connect cursor
artifactserver connect vscode
```

Remote server: **Settings → Connect your AI** has a link that opens the app with the name and the address. The app asks before it adds the server. If the app does not open, add an HTTP server with the address `https://artifacts.example.com/mcp` in its MCP settings. The links come from the documentation of [Cursor](https://cursor.com/docs/mcp/install-links) and [VS Code](https://code.visualstudio.com/api/extension-guides/ai/mcp). We did not test them with the apps.

## ChatGPT

ChatGPT uses only a remote server. Open [Plugins](https://chatgpt.com/plugins), select the plus button, and then **Add custom MCP server**. Enter the name and the address, and install the plugin. The steps come from [the documentation of OpenAI](https://developers.openai.com/api/docs/guides/custom-mcp-server). We did not test them.

## Let the AI connect itself

For an app that runs commands, **Settings → Connect your AI** has a text to copy. The app gets the commands of this guide. Read each command before you permit it. For Claude Code, the person runs the sign-in command in a terminal. The text contains no key and no password.

## Claude Desktop

Local bridge:

1. Find the absolute paths of Node.js and of the command. The app does not read the settings of your terminal:

   ```sh
   command -v node
   command -v artifactserver
   ```

2. In Claude Desktop, open **Settings → Developer** and select **Edit Config**.
3. Add the server with the two paths from step 1:

   ```json
   {
     "mcpServers": {
       "artifact-server": {
         "command": "/absolute/path/to/node",
         "args": ["/absolute/path/to/artifactserver", "mcp"]
       }
     }
   }
   ```

4. Quit Claude Desktop completely, and start it again.

On Windows, `artifactserver` is a command script. Use the path of `dist/cli/main.js` in the installed package as the first argument.

Remote server, also for claude.ai and the mobile app: **Settings → Connect your AI** has a link that opens Claude with the name and the address. We did not test the link. You can also open **Customize → Connectors**, select **Add custom connector**, and enter `https://artifacts.example.com/mcp`. In a Team or Enterprise organization, an owner adds the connector.

Limits from the documentation of Claude:

- Claude connects to a custom connector from the servers of Anthropic, also in Claude Desktop. The server needs a public HTTPS address on port 443. An address on your computer or on a private network does not work.
- API keys need the **Request headers** field, which is a beta for some organizations. If you do not have it, the server needs browser sign-in.
- The local bridge works only in Claude Desktop. It is not available on claude.ai or in the mobile app.

Sources: [custom connectors](https://claude.com/docs/connectors/custom), [use of connectors](https://support.claude.com/en/articles/11175166-use-connectors-to-extend-claude-s-capabilities), and [local MCP servers](https://modelcontextprotocol.io/docs/develop/connect-local-servers).

### The skill in the Code tab

The server offers the page guides also as the skill `artifact-server:artifact-design`. The Code tab does not show this skill if the server is only in the configuration file of the app. Add the server to Claude Code also, and then start a new session in the Code tab:

```sh
artifactserver connect claude
```

In the test on 2026-12-26, with Claude Code 2.1.358 in the Code tab and the server in both configurations, a new session listed the skill and loaded it. A session from before the change did not. Without the skill, the agent reads the same guides with `artifact_guide`.

### Pages in the built-in browser

The built-in browser of Claude Desktop 20.3155.1 cancels each request to the local computer from an isolated page. Review isolates each page, so this limit applies to a server on your computer:

- The page can use its stored data, because Review puts the page script in the page.
- The page does not show its other files: images, style sheets, scripts, and fonts. It also cannot load a file that a person stored. Put the styles, the code, and small images in the HTML file, or open the review link in your usual browser.
- A page with its own content policy in a `<meta>` element does not get the page script.

The app cancels only requests to local addresses. We did not test a server with a public address.

## Check the connection

**Settings**, then **Connect your AI** shows each app that used the server with your account, and when it last connected. A new app shows there after a few seconds. The server keeps the name of the app and the two dates, and no request. Only you see your apps.

To check the tools and the stored data too, do the steps below.

Give this instruction to the agent:

```text
Use Artifact Server. Publish a small page that shows a list of notes from
shared data. Declare the data, write one note, read it, and give me the
review link.
```

Open the review link. If Review asks for access to the stored data, select **Allow**. Check that the page shows the note. If the local bridge does not answer, run `artifactserver doctor`.
