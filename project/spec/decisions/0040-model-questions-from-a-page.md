# 0040: A page can ask a model through the provider of the operator

**Status:** Proposed. The operator must choose the provider and the limit.
**Date:** December 26, 2026

Recorded as RTM-022. The contract is in the
[runtime services spec](../artifact-runtime-services-spec.md#model).

## Decision

The server sends the question of a page to one provider that the operator
configured. It uses the key of the operator and counts tokens for each person
and for the installation. The page gets the answer and never the key.

Two adapters exist: the Claude API with its official SDK, and an endpoint with
the chat interface of OpenAI. The second one also reaches a local model.

## Choices of the operator

| Choice | Options | Recommendation |
| --- | --- | --- |
| Provider | Claude API; a compatible endpoint, also local; both adapters; the agent of the person | Both adapters, with one active at a time |
| Limit | Tokens; money with a price table; number of questions | Tokens, and a limit of money at the provider |
| People without an account | No; yes with a separate limit | No |

## Why

A key in a page is public. A key of each person would make each person open an
account at a provider. One key of the operator needs a limit, because each
question has a cost.

A price table in the server becomes incorrect when a provider changes a price.
A count of questions does not limit the cost, because one question can be one
hundred times larger than another.

We did not adopt these alternatives:

- **MCP sampling.** Version `2026-07-28` of the protocol marks it as deprecated
  and recommends a direct call to a provider.
- **The subscription of a person.** Anthropic does not permit the login of a
  Claude subscription in the product of another developer. It requires an API
  key or a cloud provider.
- **The agent of the person as the only way.** It has no key and no cost for the
  operator. It needs an agent that is connected at that time, and the answer
  can take minutes. It can become a separate function on the mailbox of
  RTM-020.
- **Tools for the model.** A question with tools is an agent. It would act with
  the rights of the person on text that others can write.

## Limits

- The limit counts tokens. The operator converts them to money.
- The provider has its own retention rules. The server cannot change them.
- A local model needs a network path from the server. A Cloudflare deployment
  has no path to a private network without more configuration.
