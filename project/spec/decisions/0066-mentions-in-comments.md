# 0066: Mentions of agents and members in comments

**Status:** Accepted
**Date:** December 29, 2026

Adds CMT-024 and CMT-025, and narrows SCP-003. The contract is in the
[artifact comments spec](../artifact-comments-spec.md#mentions).

## Decision

1. A comment can mention `@claude`, `@codex`, `@opencode`, `@pi`, `@agent`, and each
   other member who can open the artifact.
2. A mention of an agent waits up to 7 days, and the first agent that answers to the
   name gets the comment.
3. A mention of a member appears in a list in Review with the number of unread ones.
   The server sends no email.

## Why

Before this decision, a person opened a menu to send a comment to an agent, and the
agent had to be connected at that time. Nothing told a member that a comment was for
them.

## Recorded decisions

### The request names the target, and not only the text

Two members can have one name, and a name can change. The request therefore has the ID
of each member. The body must also contain the name, so that no comment calls a person
without a sign for its readers.

### A mention waits and does not fail

Most agents have no process that runs all the time. A refusal without a connected
agent would make the function useless for them. The comment shows that it waits.

### One agent gets a mention

With two agents, both could change the same artifact. A person who wants both writes
both names.

### An agent with a key of a person gets only the comments of that person

Such an agent acts with the access of the person. Without this rule, each member could
give work to the agent of another member. It is the same rule as for the button Send.

### A key cannot mention an agent

Two agents could answer each other without an end. A key can mention a member.

### The search shows the email

It is the rule of PRJ-009 for the search for people. A member without access to the
artifact does not appear, and the request refuses that member.

### The thread stays open

A bundle of the button Send holds its threads until the agent resolves them. A mention
is a part of a discussion, so other people can continue in the thread.
