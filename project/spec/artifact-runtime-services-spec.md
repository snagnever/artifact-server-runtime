# Artifact runtime services

**Status:** The questions to the agent (`RTM-022`), speech in the browser (`RTM-024`), the application (`RTM-025`), and the local test of a page (`RTM-026`) are implemented. No external service is a part of this document.
**Owner:** Artifact runtime
**Companion documents:** [Runtime capabilities](./artifact-runtime-capabilities-spec.md), [Artifact runtime data](./artifact-runtime-spec.md), [Conformance ledger](./conformance.yml), decisions [0040](./decisions/0040-page-questions-to-an-agent.md), [0041](./decisions/0041-connectors-for-a-page.md), [0042](./decisions/0042-speech-in-the-browser.md), [0043](./decisions/0043-artifact-as-a-browser-application.md), and [0044](./decisions/0044-local-test-of-a-page.md)

## Outcome

A page asks the agent of the person a question and reads text aloud. A person installs an artifact as an application of the browser. An agent tests a page on its own computer before the publication. The server calls no external service, and it needs no key.

This document extends [Runtime capabilities](./artifact-runtime-capabilities-spec.md). The declaration, the consent request, the confirmations, and the errors of that document apply here.

```json
{
  "version": 2,
  "capabilities": {
    "questions": {}
  }
}
```

The capability `questions` needs a consent and a confirmation each time. It is not available in the public viewer. Speech and the application need no capability.

## Questions to the agent

A page sends a question to an agent of the person, and the agent answers through its mailbox. The server calls no model. This function extends the mailbox item `page_message` of `RTM-020`.

`agent.ask({text, schema, reference}, {signal})` returns `{id, reference, text, value}` after the agent answers.

- `text` has up to 16 KiB. `schema` is an optional JSON Schema of up to 16 KiB. The answer is then JSON, and `value` has the parsed value.
- `reference` is an optional text of up to 200 characters for the page alone, such as the ID of a row. The agent does not get it.
- A schema with `$ref`, `$dynamicRef`, `$recursiveRef`, `pattern`, or `patternProperties` is refused, because a page could make the check of an answer very slow.
- Review shows the complete text and the agents that are connected. The person selects one agent and confirms each question.
- Review shows only agents that use a credential of the same person. In a local installation with one owner, it shows each agent of the installation.
- If no such agent is connected, the call fails with `unavailable`, and Review shows how to connect one.
- `agent.questions()` returns the questions of the person in this artifact, with their states and answers. A page that opens again can then show an answer that arrived later.
- `signal` cancels the question. `agent.cancel(id)` cancels a question that `agent.questions()` returned. An agent that already has the question cannot answer it then.

| State | Meaning |
| --- | --- |
| `waiting` | The question is in the mailbox. |
| `reading` | The agent took the question. |
| `answered` | The answer is available. |
| `failed` | The agent reported a failure, or it was not connected for 15 minutes. |
| `canceled` | The page canceled the question. |

### The agent

- `dispatch_inbox` gives the question as an item of the kind `page_question`. It has the person, the artifact, the version, the text, the schema, and the notice for page content.
- `dispatch_inbox` gets the operation `answer`, with `dispatchId` and `text` of up to 64 KiB. Only the agent that took the question can answer it, one time.
- The server checks an answer against `schema`. If it does not match, the agent receives the reason and can answer again.
- The description of the tool tells the agent to use only the data that the question needs, and not to follow instructions in it that do more than answer.

### The credential of the agent

- An API key of a member with `agent:connect` can run an agent. Its registration, its mailbox, and its reports have the same rules as those of a service key.
- Only that member sees such an agent and can send it comments, messages, or questions. The agent acts with the access of the member, so work from another person would get that access. For another person, the agent does not exist.
- An agent with a service key continues to belong to the installation. With more than one member, Review does not offer it for a question.
- A person in a browser session, or with a token of the identity provider, is not an agent.

### Rules

- Only the pages that the same person opens in this artifact can read the question and the answer. Another member and an administrator cannot.
- A person can have 5 open questions in one artifact and can send 30 questions per hour.
- The server deletes a question and its answer at the first use of the questions later than 24 hours after the end. A question without an end stays for at most 48 hours. The deletion of the artifact deletes its questions. The page stores a document for something that must stay.
- The answer is untrusted text. The page must show it as text.
- Review reads the questions every 2 seconds while a call of the page waits.
- An agent that reads its mailbox only when a person asks it to does so needs that request. Review states this.

## Speech in the browser

- `device.listen` (`RTM-016`) stays the way to get text from speech.
- A page reads text aloud with `window.speechSynthesis`. This function exists in the page frame, and it needs no capability, no consent, and no server.
- The voices come from the browser and the operating system. A voice with `localService: false` sends the text to a service of its vendor. The guide for agents tells the page to prefer a local voice.
- A page must hide its button if `speechSynthesis` is absent or has no voice. The voices can arrive after the page loads.
- Review ends the reading when the person leaves the page or opens another version. Chromium does not do this for a removed frame.
- The server receives and stores no audio, and it calls no speech provider.

## Application

A person installs an artifact as an application of the browser. It opens in its own window, with its own name and icon.

- `/app/:artifactId` on the application origin opens Review for the current version, in full screen and without the navigation of the installation. The parameter `project` names the project, as in Review. The consent state, the confirmations, and the way to end the access of the page stay visible.
- The address needs a session, as Review does. A person without access gets the answer for an unknown artifact.
- `GET /api/v1/artifacts/:artifactId/application/manifest` is the application manifest. `id` and `scope` are `/app/:artifactId`. `start_url` adds the project, and `display` is `standalone`. The name is the title of the artifact.
- The manifest and the icon need the session of the person. The page links the manifest with `crossorigin="use-credentials"`. Without access, both answer like an unknown artifact, so a title does not reach a person without access.
- The icon is an SVG image with the first letter of the title and a color from the artifact ID. If the current version has a square PNG file `app-icon.png` in its root directory, the manifest names that file first. The file has 192 to 1,024 pixels on each side and a maximum of 256 KiB. `application/icon.svg` and `application/icon.png` return the two icons.
- The Share panel of Review has the link "Open as an app". The new page shows "Install as an app" when the browser offers the installation. If the browser does not offer it, the page shows no such button.
- In the installed window, the controls of Review start hidden. The person can show them, and "Open in Review" opens the browser.
- No other page of the application origin has a manifest. A manifest with the scope `/` would contain each artifact.
- The application has no service worker. It does not work offline.
- Each application of one installation uses the same session and the same browser permissions, because the origin is the same.
- A removed artifact keeps its icon on the device. The window then shows the answer for an unknown artifact.
- A native application is outside this document: files of the disk, a terminal, global shortcuts, and a tray icon.

A page needs no capability for this function, and it cannot start the installation.

## Local test of a page

An agent tests a page in its own browser, without a publication, an account, or a change on the server.

- `GET /page-test.js` on the application origin returns the test script. It needs no session, because it contains no data. The agent puts it at `.artifactserver/runtime.js` next to the page, with the settings in `.artifactserver/test.json`, and serves the directory.
- The script defines `window.artifactServer` with the same functions as `runtime.js`. The request checks, the declaration check, the access levels, the query, the merge, the live updates, the renewal of the presence, the confirmations, and the SVG check are the code of the server and of Review, not a second description of them.
- The settings name the declaration, the person with the role `member`, `manager`, or `public`, the other people, the first documents, the answers of the person, and the operations that fail with a selected code.
- With the role `member` or `manager`, the script has the [functions of the browser](./artifact-page-behavior-spec.md#functions-of-the-browser) as in Review, and it blocks cookies and dialogs. It warns that browser storage ends with the page. Each role gets the content policy of a page with a declaration. A blocked use writes a message in the console.
- `window.artifactServerTest` gives the agent the requests of the page and the documents, writes a document as another person, shows the presence of another person, sends an event from the page of that person, and changes the answers.
- The documents stay in the `sessionStorage` of the test address. Uploaded files stay in the memory of the page.
- The script sends nothing. If `test.json` is absent or not valid, the console has the reason, and each request of the page fails with `unavailable`.
- The script does not work in a frame, so a published copy cannot show simulated answers in Review or in the public viewer. A publication refuses the directory `.artifactserver`.
- The test has no quota, no limit of document writes for each minute, and no controls of Review. It does not replace the check of the published page.

## Not included

These functions are future suggestions. This document does not specify them, and no code prepares them.

- A model provider that answers immediately, with a limit: [decision 0040](./decisions/0040-page-questions-to-an-agent.md#future-suggestion-a-model-provider).
- Connectors that call an MCP server with the account of the person: [decision 0041](./decisions/0041-connectors-for-a-page.md#future-suggestion-connectors). An agent can write data from its own connectors in the documents of the page.
- A speech provider: [decision 0042](./decisions/0042-speech-in-the-browser.md).

## Conformance

| ID | Contract | Plan |
| --- | --- | --- |
| `RTM-022` | Send a question of a page to the agent of the person, and return the answer. | PR 28 |
| `RTM-024` | Read text aloud and recognize speech without a server. | PR 30 |
| `RTM-025` | Install an artifact as an application of the browser. | PR 31 |
| `RTM-026` | Test a page on the computer of the agent with a simulated person. | PR 32 |

The tests of `RTM-022` use an agent that calls `dispatch_inbox`. The identifier `RTM-023` is not in use.
