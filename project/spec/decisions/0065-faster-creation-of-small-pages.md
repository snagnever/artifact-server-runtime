# 0065: Less work for an agent that creates a small page

**Status:** Accepted
**Date:** December 29, 2026

Adds AGT-018, AGT-019, and RTM-041. The contracts are in the
[agent tools spec](../agent-tools-spec.md#page-guides) and in the
[runtime spec](../artifact-runtime-spec.md#base-style-sheet-of-the-pages).

## Decision

1. The guide `simple` is sufficient alone for a page with one job. It has a complete
   example with stored data.
2. The server delivers the kit as a style sheet. An agent no longer copies it.
3. A new artifact can get its runtime declaration in the call that publishes it.
4. The local test uses a free port.
5. After a complete local test of the same files, one look at the published page is
   sufficient.

## Why

An agent needed 154 seconds for a shared shopping list. In one step, it read six guides,
the skill, and `artifact_capabilities`, which are about 73,000 characters together. That
reading was only 10 of the seconds. The agent then wrote the kit and the connection
again, tested the page (14 seconds went to a port that another program used), published
it, declared the data in a second call, and did the same visual check a second time.

## Recorded decisions

### The local test stays

It finds errors before other people can open the page. Only the repetition after the
publication becomes shorter.

### The name of the style sheet has a number

Saved versions of an artifact do not change, and a page depends on the style sheet. A new
kit is therefore a new file, and a test fixes the content of the present one.

### The declaration goes only with a new artifact

It belongs to the artifact and not to a version. With a new version, a declaration in the
same call could change the access of all earlier documents without the attention of the
agent.

### `artifact_capabilities` stays complete

Agents of existing installations and larger pages depend on it. Its description now says
that a small page does not need it.
