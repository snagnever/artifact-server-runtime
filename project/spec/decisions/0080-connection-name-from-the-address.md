# 0080: The name of a connection comes from the address

**Status:** Accepted
**Date:** December 30, 2026

Adds ADM-051 and changes ADM-011. Extends
[decision 0050](./0050-connect-your-ai-by-app.md). The contract is in the
[administration spec](../single-application-administration-spec.md#connection-and-help).

## Decision

1. The connection to a server at a public address has the name `artifact-lib-` and the
   part of the host that names its owner, such as `artifact-lib-acme`. A port that is not
   the default port is part of the name. The local bridge keeps `artifact-server`.
2. Claude, Cursor, and VS Code get a link with the name and the address.
3. The server has `/marketplace.json`. Claude Code installs the connection and the skill
   from it with one command.
4. An app that runs commands gets a text with which the person asks it to connect itself.
5. The steps for a public address also have ChatGPT.

## Why

Each server had the name `artifact-server`. A person with two servers got the error
"already exists" from Claude Code for the second one. A person who starts with the product
had to find the MCP settings of the app, copy an address, and install the skill with a
different command.

## Recorded decisions

### The name has at most 28 characters

An app puts the name before each tool. Codex makes a tool name of at most 64 characters,
and the longest tool of this server has 29. A longer name is cut and gets a short value
from the complete one, so that two long names stay different.

### Two addresses can still have one name

`acme.example.com` and `acme.example.org` have the same name. The complete address in the
name would make each command and tool name long. The app then says that the name exists,
and the person can write a different name in the command.

### The marketplace has the configured address, and not the address of the request

A request header can have any address. The file tells an app where to send the work of a
person, so it uses only the public address in the configuration. A server without one has
no marketplace, because the local command does more: it also starts the server.

### Claude Code downloads the skill from the public repository

Claude Code accepts an archive or a repository as the source of a plugin. The server would
need an archive of the skill in each deployment. The repository already has the skill, and
the skills command uses it too. A computer without access to GitHub uses the command that
adds only the connection. **Advanced** has it.

### No key in a link, a command, or the text

An AI app can keep the text of a conversation. Each path uses the sign-in of the app. A
server without a sign-in needs an API key, and the person puts it in the configuration.

### The person runs the sign-in of Claude Code

`claude mcp login` stops when it has no interactive terminal, so an agent cannot run it.
The text for Claude Code asks the agent to install the plugin and to give the sign-in
command to the person. Codex and OpenCode open the browser also from an agent.

### HTTPS on a name of this computer is a service

`artifactserver start` uses HTTP. A person who tests the service on `*.localhost` with
HTTPS got the local commands, which connect to a different server.
