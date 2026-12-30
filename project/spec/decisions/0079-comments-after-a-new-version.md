# 0079: Comments after an agent publishes a new version

**Status:** Accepted
**Date:** December 30, 2026

Adds CMT-031 to CMT-033. The contract is in the
[comments spec](../artifact-comments-spec.md#comments-of-other-versions).

## Decision

1. The current version lists the open comments of the other versions, with their number.
2. The viewer searches again for a text that the page writes later.
3. The reply of an agent ends the wait of a mention of one agent.

## Why

An agent and a person did the complete work on one page: the agent published it through MCP,
the person commented in the browser, and the agent corrected the page and answered each
comment. The new version then said that it had no open comments, so the person did not see
the answers. A comment on a list that came from page data said that its location was
unavailable. The next session of the agent got a comment that the agent had answered before.

## Recorded decisions

### The comments stay on their version

A copy on the new version would need a rule for the replies, the state, and the dispatches of
two threads. The passage of a comment can also be different in the new version. Thus Review
changes only the list, and the stored comment keeps its exact version (CMT-001).

### Only the current version lists the others

A person opens an earlier version to read what it had. Comments of later versions would not
be about it. A person who returns to an earlier version with **Use this version** gets the
open comments of the later ones, because that version is then the current one.

### Resolved comments of other versions stay on their version

They need no work, and an artifact can have many of them. A comment that the person resolves in
the list stays available until the list closes, so that **Undo** works.

### An answer has an author, and not the name of an agent

A key does not say if it belongs to Claude or to Codex. A comment that mentions both continues
to wait, because the wrong choice would hide the work from one of them. A repeated answer is a
smaller problem than no answer.

### The picture of a page gives no answer about its data

A page beside the library gets no data. A refusal made some pages show an error in that
picture. The application now accepts the connection and answers nothing, so the page keeps its
text for loading.
