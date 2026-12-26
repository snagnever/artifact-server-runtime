# Artifact runtime services

**Status:** The application (`RTM-025`) and speech in the browser (`RTM-024`) are specified. The model (`RTM-022`) and the connectors (`RTM-023`) are proposed: the operator has not made the choices in decisions 0040 and 0041. The ledger lists all four as `specified`. No code for the model or the connectors starts before the choices.
**Owner:** Artifact runtime
**Companion documents:** [Runtime capabilities](./artifact-runtime-capabilities-spec.md), [Artifact runtime data](./artifact-runtime-spec.md), [Conformance ledger](./conformance.yml), decisions [0040](./decisions/0040-model-questions-from-a-page.md), [0041](./decisions/0041-connectors-for-a-page.md), [0042](./decisions/0042-speech-in-the-browser.md), and [0043](./decisions/0043-artifact-as-a-browser-application.md)

## Outcome

A page asks a model a question, calls a tool with the account of the person, and reads text aloud. A person installs an artifact as an application of the browser. The page receives no key and no token.

This document extends [Runtime capabilities](./artifact-runtime-capabilities-spec.md). The declaration, the consent request, the confirmations, and the errors of that document apply here.

```json
{
  "version": 2,
  "capabilities": {
    "model": {},
    "connectors": {"servers": [{"server": "tracker", "tools": ["list_issues", "create_issue"]}]}
  }
}
```

| Capability | Needs a configuration of the operator | Confirmation each time | Public viewer |
| --- | --- | --- | --- |
| `model` | Yes | No | Not available |
| `connectors` | Yes | For each tool that can change something | Not available |

If the operator did not configure a service, its calls fail with `unavailable`. `artifact_capabilities` states which services are configured. It never states a key, an address, or a token.

## Model

`model.ask(question, {onText, signal})` sends one question and returns `{text, value, truncated}`.

| Field of `question` | Rule |
| --- | --- |
| `prompt` | Text of up to 100 KiB. |
| `instructions` | Optional text of up to 16 KiB. |
| `images` | Optional. Up to 4 images of up to 5 MiB each: JPEG, PNG, WebP, or GIF. |
| `schema` | Optional JSON Schema of up to 16 KiB. The answer is then JSON, and `value` has the parsed value. |
| `maximumTokens` | Optional. The default is 2,048, and the maximum is 8,192. |

- `onText` receives the text as it arrives. `signal` ends the question. The server then ends the request to the provider.
- `model.limits()` returns the tokens that remain for the person and the time of the next period.
- The server checks a JSON answer against `schema`. An answer that does not match fails with `failed`. The server does not ask again.
- A question that the provider refuses fails with `declined`. An answer that reached `maximumTokens` has `truncated: true`. With `schema`, that answer fails with `failed`.
- One question has a maximum time of 120 seconds. One person can have 2 questions open at the same time.
- The page cannot select the provider, the model, or an address. It gives no tools to the model.
- The server keeps no conversation. The page sends the earlier text again if it needs it.

### Configuration

| Variable | Meaning |
| --- | --- |
| `ARTIFACT_SERVER_MODEL_PROVIDER` | `anthropic` or `openai-compatible`. Without it, the service is off. |
| `ARTIFACT_SERVER_MODEL_NAME` | The model. It has no default, because it sets the cost. |
| `ARTIFACT_SERVER_MODEL_API_KEY` or `_FILE` | The key. It is optional for `openai-compatible`. |
| `ARTIFACT_SERVER_MODEL_BASE_URL` | The address of an `openai-compatible` provider. |
| `ARTIFACT_SERVER_MODEL_PERSON_DAILY_TOKENS` | Default 200,000. |
| `ARTIFACT_SERVER_MODEL_MONTHLY_TOKENS` | Default 5,000,000 for the installation. |

- An address without HTTPS is valid only for a private or loopback address.
- The key is in the memory of the server only. No database, backup, log, error, HTTP answer, or MCP result has it.

### Use and limits

- Input tokens and output tokens count. The counts come from the provider. The tokens that a model uses to think are output tokens.
- The server reserves the estimated input and `maximumTokens` in one transaction before it sends the question. It replaces the reservation with the real count after the answer. Questions that run at the same time cannot reserve more than the limit. The real count can exceed the estimate of a question.
- A question that does not fit fails with `limit_reached`, and the server sends nothing to the provider.
- An interrupted question counts what the provider reported. If the provider reported nothing, the reservation counts.
- The daily period starts at 00:00 UTC. The monthly period starts on the first day of the month at 00:00 UTC.
- The server stores the count for each person, artifact, and day for 90 days. It stores no question and no answer. An administrator can read the counts.
- These limits count tokens and not money. The operator sets a limit of money at the provider.

### Privacy

- The consent request names the provider and the model. It states that the page can send its content, and the content that the person enters, to that provider.
- A change of the provider asks each person again. A change of the model does not.
- The answer of a model is untrusted text. The page must show it as text. The guide for agents states this.

## Connectors

A connector is a remote MCP server that the operator listed. Each person connects it with their own account. A page calls only the tools that its declaration names.

| Page call | Result |
| --- | --- |
| `connectors.status()` | The declared servers, and whether the person connected each one. |
| `connectors.connect(server)` | Opens the connection window of Review. |
| `connectors.describe(server)` | The declared tools, with their descriptions and input schemas. |
| `connectors.call(server, tool, arguments)` | The result of the tool, up to 1 MiB. |

- The declaration names up to 5 servers and up to 20 tools for each server. An unknown server is valid in the declaration, and its calls fail with `unavailable`.
- A tool without `readOnlyHint: true` needs a confirmation each time. Review shows the server, the tool, and the exact arguments.
- A tool that the declaration does not name fails with `not_declared`. The server refuses it before a request leaves.
- The arguments have a limit of 256 KiB. One call has a maximum time of 60 seconds. One person can make 60 calls per minute.
- A call that needs an answer from the person during its execution fails with `failed`. This version does not support such calls.
- The result is untrusted content. The page must show text as text.

### Configuration

`ARTIFACT_SERVER_CONNECTORS_FILE` names a JSON file with up to 20 servers. Each entry has `name`, `title`, `url`, and optional `clientId`, `clientSecretFile`, and `scopes`. `ARTIFACT_SERVER_CONNECTOR_KEY` or `_FILE` has a key of 32 random bytes in base64. If a server is listed and the key is absent, the application does not start.

- The server sends requests only to a listed address and to the authorization server that this address names. It follows no redirect to another host.
- The authorization server must have an HTTPS address. The server refuses a private, loopback, or metadata address, unless the operator listed the same host.
- No page, artifact, HTTP client, or MCP client can add an address.

### Authorization

The server is an MCP client of the version `2026-07-28`, with OAuth 2.1, PKCE, and the resource parameter.

1. It uses the `clientId` of the operator, if one exists.
2. If not, it uses a Client ID Metadata Document at `/.well-known/artifactserver/connector-client.json`. This needs a public HTTPS address of the installation.
3. If not, it uses Dynamic Client Registration. The MCP specification marks it as deprecated.
4. If none works, the connection fails, and Review asks the person to tell the operator.

- An installation on a local address cannot use the second way, because the authorization server cannot read the document.
- The callback checks `state`, `iss`, and the session of the person who started the connection.
- A credential belongs to one person, one listed server, and one issuer. A change of the issuer deletes it.

### Tokens

- The server encrypts each token with AES-256-GCM. The person, the server, and the issuer are authenticated data, so a row cannot serve another person.
- No page, Review response, MCP result, log, or export has a token. An administrator cannot read or use the token of another person.
- The connection ends when the person ends it, when an administrator removes the person, or when the operator removes the server from the list. The server deletes the row and tries to revoke the token.
- A backup has the encrypted rows and not the key. A restore with another key asks each person to connect again.
- The action ledger records a connection, its end, and each call that needed a confirmation. It has the server and the tool, and not the arguments.

## Speech in the browser

- `device.listen` (`RTM-016`) stays the way to get text from speech.
- A page reads text aloud with `window.speechSynthesis`. This function exists in the page frame, and it needs no capability, no consent, and no server.
- The voices come from the browser and the operating system. A voice with `localService: false` sends the text to a service of its vendor. The guide for agents tells the page to prefer a local voice.
- A page must hide its button if `speechSynthesis` is absent or has no voice.
- The server receives and stores no audio, and it calls no speech provider.

## Application

A person installs an artifact as an application of the browser. It opens in its own window, with its own name and icon.

- `/app/:artifactId` on the application origin opens Review for the current version, without the navigation of the installation. The consent state, the confirmations, and the way to end the access of the page stay visible.
- The address needs a session, as Review does. A person without access gets the answer for an unknown artifact.
- `/app/:artifactId/manifest.webmanifest` is the application manifest. `id`, `start_url`, and `scope` are `/app/:artifactId`, and `display` is `standalone`. The name is the title of the artifact.
- The manifest and the icon need the session of the person. The page links the manifest with `crossorigin="use-credentials"`. Without access, both answer like an unknown artifact, so a title does not reach a person without access.
- The icon is an SVG image with the first letter of the title and a color from the artifact ID. If the current version has a square PNG file `app-icon.png` of 192 to 1,024 pixels in its root directory, the manifest names that file also.
- Review shows "Install as an app" when the browser offers the installation. If the browser does not offer it, Review shows no such button.
- No other page of the application origin has a manifest. A manifest with the scope `/` would contain each artifact.
- The application has no service worker. It does not work offline.
- Each application of one installation uses the same session and the same browser permissions, because the origin is the same.
- A removed artifact keeps its icon on the device. The window then shows the answer for an unknown artifact.
- A native application is outside this document: files of the disk, a terminal, global shortcuts, and a tray icon.

A page needs no capability for this function, and it cannot start the installation.

## Conformance

| ID | Contract | Plan |
| --- | --- | --- |
| `RTM-022` | Answer a question of a page with the provider of the operator, under a limit. | PR 28 |
| `RTM-023` | Call declared tools with the account of the person. | PR 29 |
| `RTM-024` | Read text aloud and recognize speech without a server. | PR 30 |
| `RTM-025` | Install an artifact as an application of the browser. | PR 31 |

The tests use a local test provider and a local MCP server with OAuth. They do not prove the behavior of a real provider.
