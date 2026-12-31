# 0081: The server knows which AI apps a person connected

**Status:** Accepted
**Date:** December 31, 2026

Adds ADM-052. Extends [decision 0050](./0050-connect-your-ai-by-app.md) and
[decision 0080](./0080-connection-name-from-the-address.md). The contract is in the
[administration spec](../single-application-administration-spec.md#connection-and-help).

## Decision

1. A new table has one row for each person and AI app: the name that the app gives
   itself, the first connection, and the last connection.
2. The MCP endpoint writes the row after it accepts the credential of a request.
3. **Connect your AI** shows the apps of the person. It reads the list every four seconds
   while the page is visible.
4. `GET /api/v1/ai-connections` gives the list to its person.

## Why

A person followed the steps and got no sign that they worked. The application also could
not make a difference between a person who starts and a person who already uses an AI, so
it could not show the first steps at the correct time.

## Recorded decisions

### The name comes from the app and is not a proof

MCP has no other source for it. A person can thus put any name in their own list, and
nowhere else. The server removes the hidden characters, keeps 64 characters, and keeps 20
apps for each person. No permission uses the name.

### One write in five minutes

An app sends many requests. Each server process remembers the last write of each app and
writes again after five minutes. An app of the 2025 protocol gives its name only when it
starts, so its last connection is its last start.

### The local bridge has a header

The bridge has one connection to the server with its own name. It adds the header
`artifact-server-app` with the name of the app that started it. An app without the bridge
can send the header too, with the same limits as the name.

### A person sees only their own apps

An administrator does not see the list of another person. No function needs it, and the
list says which products a person uses.

### The server keeps the row when an app disconnects

MCP over HTTP has no end of a connection. The date of the last connection tells the
person if the app still operates.
