# 0077: Clear results in the menu, in Share, and in History

**Status:** Accepted
**Date:** December 30, 2026

Adds ADM-030 to ADM-032 and changes two names of
[decision 0049](./0049-short-permission-question.md). The contract is in the
[administration spec](../single-application-administration-spec.md#the-actions-of-an-artifact-in-the-menu).

## Decision

1. **More** has **Rename**, **Page data**, and **Delete artifact**.
2. **Share** says that a loopback link opens only on this computer, and that **Only me**
   takes the access from the local agent.
3. **Use this version** opens the version that the person selects.

## Why

Four participants did the same tasks in a usability test. Each participant was a new
Claude session that saw only the screen. On a phone, the participant did not find how to
change the name. All four copied a public link that opens only on their own computer. All
four were not sure who can open an artifact with **Only the owner**, because the owner was
the local agent. After a return to an earlier version, all four saw the wrong version and
asked if the change was complete.

## Recorded decisions

### A dialog for the name, not the field of the bar

The bar changes the name in its place, but the bar of a phone has no room for the name.
One dialog in both menus is easier to find than two controls for two sizes.

### The text of the link uses the address, not a setting

Review reads the host of the link. A loopback host opens on no other computer, so the text
is true without a new value from the server. A server with a private network address has no
such text, because Review cannot know who reaches that network.

### The rule of access does not change

Only a person counts as an owner for **Only me**. The local agent loses the artifact that
it created. This rule stays, and **Share** now says it.

### AI agent of this server, not "Your agent"

The words of decision 0049 stay correct: each person sees the same name. **Local agent**
did not tell the participants that the owner was their AI.

### What the second test changed

Other participants did the same tasks after the corrections. They asked for these changes:

- **Share** on a local server no longer says that anyone who can reach the server can open
  the page. That sentence and the text of the link contradicted each other.
- **Link copied** stays, because the word on the button left after two seconds.
- The table of the page data keeps **Edit** and **Delete** in view on a phone. A fixed column
  needs less space than one card for each record.
- **All artifacts** returns to the project where the search started, as Back does.

### What this decision leaves out

**Undo** after a deletion is not in this change.
