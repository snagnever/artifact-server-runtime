# 0076: An installer connects Claude Desktop

**Status:** Accepted
**Date:** December 30, 2026

Adds ADM-046 to ADM-048 and extends
[decision 0050](./0050-connect-your-ai-by-app.md). The contract is in the
[administration spec](../single-application-administration-spec.md#installer-for-claude-desktop).

## Decision

1. The local server makes an MCP bundle, and the person installs it in Claude Desktop with
   a double click.
2. The bundle is a small launcher with the paths of the computer. It is not a copy of the
   server.
3. The text for the configuration file stays in **Advanced**, with the correct paths.
4. `artifactserver start` writes the record of the local service.

## Why

In the usability test of December 30, 2026, three participants of three found the steps
for Claude Desktop, and none of them could follow the steps alone. Step 1 needed a
terminal, and step 3 needed a change of a JSON file.

## Recorded decisions

### The server makes the file

A file in a release does not know the data directory of the person. The old steps did not
name it, so Claude used `~/.artifact-server` also when Review showed different data. The
server that shows the screen knows its program, its Node.js, and its data directory.

### A launcher, not the complete server

Claude Desktop supplies its own Node.js, and its version can be older than the server
needs. The bridge also starts a process that continues after the app closes. The Node.js of
the server is correct for both. The person already has the server, because the person sees
the screen.

A bundle with the complete server can connect a person who has no server yet. That is a
different product step, and this decision does not include it.

### The launcher copies the messages

Claude Desktop can run the launcher in a process without a real standard input. A bridge
that inherits the input then receives nothing. The launcher copies each stream.

### The record of the local service

The bridge looks for the record and starts a server when there is none. A server that a
person started with `artifactserver start` had no record. Claude then used a second server
for the same data, and its links had a different port.

### No signature

Claude Desktop installs a bundle without a signature, and its documentation does not
require one. Each computer makes a different file, so a signature needs a private key on
each computer. That key proves nothing to the person.

### What this decision leaves out

The other apps keep their commands. The text of the installation screen of Claude Desktop
is in English. The bundle was not installed on Windows.
