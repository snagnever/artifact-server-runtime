# 0041: A page can call MCP tools with the account of the person

**Status:** Proposed. The operator must choose who adds a server.
**Date:** December 26, 2026

Clarifies SCP-006 and SCP-007. Recorded as RTM-023. The contract is in the
[runtime services spec](../artifact-runtime-services-spec.md#connectors).

## Decision

The operator lists remote MCP servers. Each person connects a listed server
with their own account. A page calls only the tools that its declaration names.
The server keeps the tokens encrypted and makes the calls.

## Choices of the operator

| Option | What it needs | Effect |
| --- | --- | --- |
| A list of the operator, with the account of each person (recommended) | A list, an encryption key, and sometimes a client ID for a server | Requests leave only to listed hosts |
| Each person adds an address | The same key, and a filter for private addresses and changed DNS answers | A person can make the server call an unknown host |
| One account for the installation | One credential for each server | Each person acts as the same account |
| No connectors now | Nothing | Plan PR 29 waits |

## Why

A page has no network access, and it must not have a token. The server is then
the only place that can call another service. A list of hosts keeps SCP-006: the
server is not a proxy for an arbitrary host.

One shared account would hide who made a change in the other service. It would
also give a person data that their own account cannot read.

Local MCP servers of a person are outside this decision. The server cannot
start or reach a program on the computer of the person.

## Limits

- Client ID Metadata Documents need a public HTTPS address. A local
  installation needs a client ID from the operator or Dynamic Client
  Registration, which is deprecated.
- `readOnlyHint` comes from the listed server. A server with a false hint
  avoids the confirmation. The operator decides which servers to trust.
- A person who can read the database and the encryption key can read the tokens.
