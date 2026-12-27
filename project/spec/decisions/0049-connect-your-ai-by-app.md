# 0049: Settings starts with the steps for one AI app

**Status:** Accepted
**Date:** December 27, 2026

Adds ADM-011 and changes SND-002-F. Extends
[decision 0047](./0047-technical-items-in-advanced.md). The contract is in the
[administration spec](../single-application-administration-spec.md#connection-and-help).

## Decision

1. `/review/settings` shows **Connect your AI**. The person selects an app and sees
   only the steps of that app.
2. **Members** has the name **People**, and **Public links** has the name **Shared
   links**. The addresses of the pages stay the same.
3. **API keys** and **WebMCP** are in a group with the name **Advanced**. The server
   address, the diagnostic commands, and the agent skill are in **Advanced** on the
   connection page.
4. **Help** has the keyboard shortcuts and the links. The catalog footer has no
   button for the shortcuts.
5. The mark above the catalog shows the list. The page with the animation and the
   links to the original project is removed.
6. **Comments** has no **Connect agent** menu. A link below an open comment opens the
   steps.

## Why

The connection page named MCP, a local installation, a remote server, and a skill, and
the person had to know which of them applied. The person knows the name of the app. The
address of the page tells Review if the server is on the same computer.

## Recorded decisions

### The person selects the app, and Review does not find it

A web page cannot read which apps are on the computer. `artifactserver connect` can,
so that command stays in **Advanced**.

### The steps are in the application

A link to a guide does not have the address of the server, and a server without access
to the internet cannot open it. The commands are the same as in
[the guide of the apps](../../../docs/mcp-clients.md). A change of one needs a change
of the other.

### A link in Comments, only with an open comment

Without a link, a person with no connected AI cannot learn that comments can go to it.
Without an open comment, there is nothing to send.

### The choice for single keys stays reachable without a key

When the single keys are off, **?** does not open the list. **Help** is then the way to
turn them on.
