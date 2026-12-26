# 0041: A page calls no connector now

**Status:** Accepted
**Date:** December 26, 2026

Keeps SCP-006 and SCP-007 without a change. The status of the page functions is
in the [runtime services spec](../artifact-runtime-services-spec.md#not-included).

## Decision

A page cannot call an MCP server or another external service. The server
sends no request for a page. No requirement and no code prepares this function.

Vitor made this choice on December 26, 2026: connectors are a future
suggestion.

## The way that exists

An agent reads the data with its own connectors and writes it in the documents
of the page with `data_write`. The page shows the data of the last write, and
live updates (`RTM-012`) show a new write in an open page.

The data is not current at each opening. An agent must write it again. All
persons who can read the document see the data of the account of the agent.

## Why

Connectors need a sign-in for each person, and the server must keep tokens. That
is the largest cost of this phase, and the present use does not need it.

## Future suggestion: connectors

A later decision can add this function. The study of December 26, 2026 found:

- **Who adds a server:** the operator lists remote MCP servers, and each person
  connects their own account. A list keeps SCP-006, because the server is then
  not a proxy for an arbitrary host. An address from a person needs a filter for
  private addresses and changed DNS answers. One shared account would hide who
  made a change, and it would show data that a person cannot read.
- **What a page calls:** only the tools that its declaration names. A tool
  without `readOnlyHint: true` needs a confirmation each time. A server with a
  false hint avoids the confirmation.
- **Tokens:** the server encrypts each token with a key of the operator, for one
  person, one server, and one issuer. No page, log, or result has a token.
- **Sign-in:** the MCP version `2026-07-28` prefers Client ID Metadata Documents,
  which need a public HTTPS address of the installation. It marks Dynamic Client
  Registration as deprecated. A local installation then needs a client ID from
  the operator.
- **Local MCP servers:** the server cannot start or reach a program on the
  computer of a person.
