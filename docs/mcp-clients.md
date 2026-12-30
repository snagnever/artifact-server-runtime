# Connect each AI app

This guide connects Claude Code, Codex, OpenCode, and Claude Desktop to Artifact Server. **Settings → Connect your AI** in Review has the steps for each app, with the address of your server. For the tools and the rules of the connection, see [Connect AI agents with MCP](./mcp.md).

Each app has two ways to connect:

- **Local bridge:** the app starts `artifactserver mcp` on your computer. The bridge starts the local server and uses its private credential. The local server continues after the app closes, so the review links stay open. You need Node.js 24 and the `artifactserver` command.
- **Remote server:** the app sends requests to `https://artifacts.example.com/mcp`. Use browser sign-in if the server offers it. Otherwise, an administrator issues an API key under **Settings → API keys**.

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

These tests used the configuration file of Claude Desktop. The installer came later. Its launcher passed on Linux with a client of the MCP SDK and in a Node.js process of Electron.

Not tested: a remote server with Claude Desktop, browser sign-in, and Windows. The remote server of the test used HTTP on the same computer. The instructions for a remote server in Claude Desktop come from its public documentation.

## After an update of the server

An app can keep the tool list that it read when it connected. After you update Artifact Server, close the app completely and open it again. If you do not, the app does not show new tools, and it can use old descriptions.

If the kept list comes from an older server version, Claude Desktop can also reject a correct result with the message `Structured content does not match the tool's output schema` or `must NOT have additional properties`. The operation on the server is complete in that case. Do not publish again. Restart the app, and then use `artifact_list` to find the artifact.

## Claude Code

Local bridge:

```sh
artifactserver connect claude
```

Remote server with an API key. Set the environment variable `ARTIFACT_SERVER_API_KEY` first. The single quotes keep the name of the variable, not the key, in the configuration:

```sh
claude mcp add --scope user --transport http artifact-server https://artifacts.example.com/mcp \
  --header 'Authorization: Bearer ${ARTIFACT_SERVER_API_KEY}'
```

If the server offers browser sign-in, omit `--header`, start Claude Code, and select the server in `/mcp`.

Limits:

- Claude Code first gives the model only the names of the tools. The model loads each tool with a search before the first call.
- For a tool with structured content, the model gets only that content. It does not see the notice about queued review work, which is a separate text. Ask the agent to call `dispatch_inbox`, or use the [channel bridge](../integrations/claude-channel/README.md).
- In `claude -p`, permit the tools with `--allowedTools "mcp__artifact-server__*"`.
- Claude Code 2.1.331 and later can show the page guides as the skill `artifact-server:artifact-design`. It does not show skills of an MCP server in `claude -p`. For the other conditions, see [where MCP skills are supported](https://code.claude.com/docs/en/mcp#requirements-for-skills-from-mcp-servers).

## Codex

Local bridge:

```sh
artifactserver connect codex
```

Remote server with an API key:

```sh
codex mcp add artifact-server --url https://artifacts.example.com/mcp \
  --bearer-token-env-var ARTIFACT_SERVER_API_KEY
```

If the server offers browser sign-in, omit the last option and use `codex mcp login artifact-server`.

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
opencode mcp add artifact-server --url https://artifacts.example.com/mcp \
  --header 'Authorization=Bearer {env:ARTIFACT_SERVER_API_KEY}'
```

If the server offers browser sign-in, omit `--header` and use `opencode mcp auth artifact-server`. To examine the connection, use `opencode mcp list`.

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

## Claude Desktop

Local server, with the installer:

1. In Artifact Lib, open **Settings → Connect your AI** on the computer of the server. Select **Claude Desktop** and download the installer, `artifact-lib.mcpb`.
2. Open the file. Claude Desktop shows **Artifact Lib**. If nothing opens, go to **Settings → Desktop app** in Claude Desktop, select **Manage** next to **Extensions**, and drag the file to that page. Some versions have **Extensions** directly in **Settings**.
3. Select **Install**, and confirm.

The installer contains the paths of the program, of Node.js, and of your data directory. It contains no credential. It works only on the computer that made it. Download and install it again after you move the program or the data directory. An update in the same place needs no new installer. To remove the connection, remove **Artifact Lib** on the **Extensions** page.

If the server is already in the configuration file of Claude Desktop, remove that entry. If you do not, Claude has each tool two times.

An organization can turn off extensions or permit only its own list. In that case, use the configuration file:

1. In Artifact Lib, open **Settings → Connect your AI → Advanced** and copy the text under **Claude Desktop without the installer**. It has the paths of your computer.
2. In Claude Desktop, open **Settings → Developer** and select **Edit Config**. Put the text in the file. If the file has other servers, add only the part of `artifact-server`.
3. Quit Claude Desktop completely, and start it again.

Remote server: open **Customize → Connectors**, select **Add custom connector**, and enter `https://artifacts.example.com/mcp`. In a Team or Enterprise organization, an owner adds the connector.

Limits from the documentation of Claude:

- Claude connects to a custom connector from the servers of Anthropic, also in Claude Desktop. The server needs a public HTTPS address on port 443. An address on your computer or on a private network does not work.
- API keys need the **Request headers** field, which is a beta for some organizations. If you do not have it, the server needs browser sign-in.
- The local bridge works only in Claude Desktop. It is not available on claude.ai or in the mobile app.

Sources: [custom connectors](https://claude.com/docs/connectors/custom), [use of connectors](https://support.claude.com/en/articles/11175166-use-connectors-to-extend-claude-s-capabilities), [local MCP servers](https://modelcontextprotocol.io/docs/develop/connect-local-servers), and [desktop extensions](https://claude.com/docs/connectors/custom/add-unlisted).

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

Give this instruction to the agent:

```text
Use Artifact Server. Publish a small page that shows a list of notes from
shared data. Declare the data, write one note, read it, and give me the
review link.
```

Open the review link. If Review asks for access to the stored data, select **Allow**. Check that the page shows the note. If the local bridge does not answer, run `artifactserver doctor`.
