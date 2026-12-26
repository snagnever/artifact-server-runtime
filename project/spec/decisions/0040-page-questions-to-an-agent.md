# 0040: A page asks the agent of the person, and the server calls no model

**Status:** Accepted
**Date:** December 26, 2026

Extends the mailbox of decision 0021. Recorded as RTM-022. The contract is in
the [runtime services spec](../artifact-runtime-services-spec.md#questions-to-the-agent).

## Decision

A page can send a question to an agent that the person connected. The agent
answers through its mailbox, and the page receives the answer. The server has
no model provider, no key, and no cost for an answer.

Vitor made this choice on December 26, 2026: the simple way now, and a provider
as a future suggestion.

## Why

The server already has a mailbox for agents. An agent from Claude Desktop,
Claude Code, Codex, or OpenCode can read it through MCP, so the function does
not depend on one provider. The person already pays for that agent.

An agent belongs to a person if it uses an API key of that person. Before this
decision, only service keys ran agents, so an installation with several members
had no agent of one person. A key of a member with `agent:connect` can now run
an agent, and only that member can send it work. This extends DSP-002.

We did not adopt these alternatives:

- **MCP sampling.** Version `2026-07-28` of the protocol marks it as deprecated.
- **The subscription of a person in the server.** Anthropic does not permit the
  login of a Claude subscription in the product of another developer.
- **An answer without a confirmation.** The text comes from a page that another
  member can change. It could give instructions to the agent of the person.
- **Any agent of the installation.** It would let a person use the agent and the
  cost of another person.

## Limits

- An answer needs an agent that is connected and reads its mailbox. It can take
  minutes. This is not suitable for a button that must answer immediately.
- The page gets the complete answer. It gets no text while the agent writes.
- An agent can have access to the files and tools of the person. The answer can
  contain such data, and the page can store it.

## Future suggestion: a model provider

A later decision can add a provider that answers immediately. It is not
specified, and no code prepares it. The study of December 26, 2026 found:

- Two adapters cover the wanted cases: the Claude API with its official SDK, and
  an endpoint with the chat interface of OpenAI, which also reaches a local
  model.
- The operator supplies the key or the address. No page, database, log, or
  answer has the key.
- A limit in tokens for each person and for the installation, and a limit of
  money at the provider, control the cost.
- A local model has no cost for each answer. Its machine must be on, and the
  server must reach it.
