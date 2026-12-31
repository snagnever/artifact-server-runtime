# Page data

An HTML page can keep JSON documents on the server. A poll can store votes, a checklist can store its state, and a form can store drafts. The page needs no server code and no credential.

For a complete page, see the [poll example](../skills/artifact-server/assets/poll/index.html) and its [declaration](../skills/artifact-server/assets/poll/declaration.json). To set limits and to protect the data, see [Operate page data](./page-data-operations.md).

## Add data to a page

1. Add the page script to the HTML before your own script:

   ```html
   <script src="/.artifactserver/runtime.js"></script>
   ```

2. Publish the artifact.
3. Declare the data. An agent can send the declaration of a new artifact in `runtime` when it publishes the page. For an artifact that exists, use the MCP tool `artifact_set_runtime`, or `PUT /api/v1/artifacts/:artifactId/runtime`:

   ```json
   {
     "version": 1,
     "data": {
       "collections": {
         "votes": {"read": "member", "write": "author"}
       },
       "personal": true
     }
   }
   ```

4. Open the artifact in Review. Review asks each person one time whether the page can use the data. The question has one line for each thing, and **See details** has the rule of each collection.

The script works in Review and in the public viewer. In a raw version link, each request fails with `unavailable`. Do not publish the page with `reviewMode` `annotate` if people must use its controls immediately. See [Review mode](./review-mode.md).

## Read and write documents

The script defines `window.artifactServer.data`:

```js
const {shared, personal, whoami} = window.artifactServer.data;

const {visitorId, manager} = await whoami();
await shared("votes").set(visitorId, {choice: "a"});
const {documents, nextCursor} = await shared("votes").list({limit: 100});
await personal("drafts").merge("current", {text: "Hello"});
```

`shared(collection)` and `personal(collection)` have these methods. Each method except `watch` returns a promise.

| Method | Result |
| --- | --- |
| `get(id)` | One document: `{id, collection, value, revision, author, createdAt, updatedAt}`. |
| `list({limit, cursor})` | `{documents, nextCursor}`. `nextCursor` is `null` on the last page. A page has 100 documents by default and at most 200. |
| `query({where, orderBy, limit, cursor})` | `{documents, nextCursor}` with the documents that match. See [Find documents](#find-documents). |
| `set(id, value, {expectedRevision})` | `{id, collection, revision, updatedAt}`. It replaces the value. |
| `merge(id, value, {expectedRevision})` | The same result as `set`. `null` deletes a member. |
| `delete(id, {expectedRevision})` | `{existed}`. |
| `watch(options, callback, onError)` | A function that ends the watch. It is not a promise. See [Show the changes of other people](#show-the-changes-of-other-people). |

- A value is a JSON object of at most 256 KiB, unless the operator sets another limit.
- `expectedRevision` is optional. Send the revision that the page read to detect a change by another person. Send `0` if the document must not exist.
- `author` and `visitorId` are IDs that apply to one artifact. Without the `profile` capability, the page receives no name and no email address. It never receives an account ID.
- In a collection with `write` `author`, a person can create a document with any free ID. For one vote for each person, use `visitorId` as the ID and count only documents where `id` equals `author`.
- A collection can be a nested path, such as `shared("boards/roadmap/cards")`. See [Nested collections](#nested-collections).
- `list`, `query`, and `get` return the documents of one moment. Use `watch` to receive later changes.

## Nested collections

Version 2 of the declaration accepts a path with 2 or 3 collection names. A name in braces stands for the ID of a document:

```json
{
  "version": 2,
  "data": {
    "collections": {
      "boards": {"read": "member", "write": "manager"},
      "boards/{board}/cards": {"read": "member", "write": "author"}
    }
  }
}
```

The page uses the real ID, for example `shared("boards/roadmap/cards")`. Each path has its own access levels: the levels of `boards` do not apply to the cards. The deletion of a board does not delete its cards. A page cannot list the nested collections. It reads the IDs from the documents in `boards`, so the same people need access to that collection.

## See the stored data

The owner and the administrators can see, download, change, and delete the shared documents in Review, in the **Data** tab. See [See, download, and change the data](./page-data-operations.md#see-download-and-change-the-data).

## Test the access levels

The owner and the administrators can see the page as a member sees it. Open the artifact in Review, open **Details**, then **Advanced**, and select **View as member**. The page opens again with the rules of a member. Writes in this state are real. Select **Stop viewing as member** to end it.

## Test a page on your computer

The script `/page-test.js` of the server takes the place of `runtime.js` in a test. It has the same functions, and it answers them itself in the browser, with a simulated person, simulated documents, and simulated answers. The test needs no publication and no account, and it sends nothing to a server.

1. Put the script and the settings in the directory of the page:

   ```sh
   mkdir -p page/.artifactserver
   curl --fail --output page/.artifactserver/runtime.js "https://artifacts.example.com/page-test.js"
   ```

   If the page uses the [base style sheet](#base-style-sheet-of-the-server), also save `https://artifacts.example.com/page-kit/1.css` as `page/.artifactserver/kit/1.css`.

2. Write `page/.artifactserver/test.json`. Only `declaration` is necessary.

   ```json
   {
     "declaration": {
       "version": 2,
       "data": {"collections": {"votes": {"read": "member", "write": "author"}}},
       "capabilities": {"downloads": {}, "profile": {"email": false}}
     },
     "visitor": {"name": "Ana", "role": "member"},
     "people": [{"visitorId": "vis_ben", "name": "Ben"}],
     "documents": [
       {"collection": "votes", "id": "vis_ben", "author": "vis_ben", "value": {"choice": "soup"}}
     ],
     "answers": {"consent": true, "refuse": ["downloads"]},
     "failures": {"merge": "conflict"}
   }
   ```

3. Serve the directory on a free port, and open the address that the command prints:

   ```sh
   python3 -u -m http.server 0 --bind 127.0.0.1 --directory page
   ```

4. Read the console of the browser. A message that starts with `Page test` names a wrong setting, or a function that does not work in Review.
5. Delete `page/.artifactserver` before you publish. The server refuses a file in this directory.

| Setting | Meaning |
| --- | --- |
| `visitor` | `name`, `email`, `visitorId`, and `role`: `member`, `manager`, or `public`. `public` is the public viewer. |
| `people` | The other people whom `profile.find` and `profile.get` find. |
| `documents` | The documents of the first visit. `scope` is `shared` or `personal`. |
| `projectFiles` | The other artifacts that the person can open: `[{"artifactId": "art_example", "name": "Prices", "files": [{"path": "data.json", "mediaType": "application/json", "text": "{}"}]}]`. |
| `answers.consent` | Whether the person allows the data. |
| `answers.email` | Whether the person allows the email address. |
| `answers.refuse` | The confirmations that the person refuses: `agent`, `comments`, `device`, `downloads`, `publish`, `questions`. |
| `answers.agent` | The answer to each question of `agent.ask`. With `null`, the questions wait until `configure` sets a text. |
| `answers.speech` | The text that `device.listen` returns. |
| `failures` | The code that each call of an operation gets, such as `{"set": "quota_exceeded", "files.upload": "too_large"}`. The operation is the name of the function, without `data`, `shared`, and `personal`. For `presence.watch` and `events.on`, it is `presence.start`. |

A test can use `window.artifactServerTest` in the console or in a script:

- `calls()` returns each request of the page with its `operation` and its `error`.
- `changeAs(visitorId, {collection, id, value})` writes a document as another person. The value `null` deletes it. The watches of the page then get the change.
- `presentAs(visitorId, state)` shows another person who has the page open. The state `null` removes the person. `sendAs(visitorId, topic, value)` sends an event from the page of that person.
- `configure({answers, failures})` changes these settings while the page is open.
- `documents()` returns each document of the test. `reset()` makes the next reload start again with `test.json`.

The access levels, the revisions, the queries, and the error codes are those of the server. The test also has the limits of Review for hosts that are not on the [list of public hosts](#public-hosts-for-code-and-fonts), `localStorage`, dialogs, and forms. These parts are different from the server:

- The documents and the questions to the agent stay until the tab closes. Uploaded files do not stay after a reload.
- No agent receives the message of `agent.send`. The call returns `{sent: true}`. Set `failures` to `{"agent.send": "unavailable"}` to see the state without a connected agent.
- There is no quota and no limit for the writes in one minute. Use `failures` to see these states.
- `downloads.save` saves no file. `publish.save` changes no file and does not start the page again. To see the page after a publication, change the file and reload.
- The photo, the recording, and the movement are always the same.
- The controls of Review do not appear. Open the published page in Review one time also.

## Find documents

`query` returns the documents that match every condition in `where`, in the order of `orderBy`:

```js
const {documents, nextCursor} = await shared("tasks").query({
  where: [
    {field: ["status"], op: "eq", value: "open"},
    {field: ["due"], op: "lt", value: "2027-01-01"},
  ],
  orderBy: {field: ["due"], direction: "asc"},
  limit: 20,
});
```

- `field` is a list of 1 to 4 keys, from the outside to the inside of the value: `["address", "city"]`. `["$id"]`, `["$author"]`, `["$createdAt"]`, and `["$updatedAt"]` select a field of the document itself.
- `op` is `eq`, `ne`, `lt`, `lte`, `gt`, `gte`, `in`, `contains`, or `exists`. `in` needs an array of 1 to 20 values. `contains` finds one value in a stored array. `exists` needs `true` or `false`.
- A condition matches only a value of the same JSON type. The text `"7"` does not match the number `7`. A missing field matches only `exists` with `false`, and it does not match `ne`.
- The order is `null`, `false`, `true`, numbers, then texts. Documents without such a value come last in both directions, so leave out an unknown date instead of writing `null`. Documents with the same value, and all documents without `orderBy`, are in the order of their ID. A text sorts by its first 256 characters.
- Dates sort correctly as ISO 8601 text, for example `2027-01-31`.
- Send `nextCursor` as `cursor` with the same `where` and `orderBy` to read the next page. If a document changes between two pages, it can appear twice or not at all.
- A query has at most 10 conditions. It can read every document of the collection, so a large collection takes more time.

## Show the changes of other people

`watch` runs a query and runs it again after each change of the collection:

```js
const stop = shared("tasks").watch(
  {orderBy: {field: ["due"]}, limit: 100},
  ({documents}) => showTasks(documents),
  ({code}) => showMessage(code),
);
```

- The options are those of `query`, without `cursor`. Send `{}` for the first 100 documents in the order of their ID.
- The callback receives `{documents, nextCursor}`: first the current result, then the complete new result after each change. It also runs after a change that does not affect the result, and after a write of the page itself.
- In Review, a change usually arrives in 1 to 3 seconds. In the public viewer, it takes about 10 seconds. Several fast changes can arrive as one result.
- To follow a collection with more than 200 documents, use `limit: 1` as a signal and read all pages with `list` in the callback.
- `onError` receives the error if the watch cannot start or if it ends. For example, `consent_required` means that the person withdrew the permission. A short network failure does not end a watch.
- A page can have 20 watches at the same time. One more fails with `limit_reached`. Call `stop()` for a part of the page that is not visible any more.
- Nothing arrives while the browser tab is hidden. When the tab is visible again, the callback runs if something changed.

## Use capabilities

A version 2 declaration has the same `data` field and can also name capabilities:

```json
{
  "version": 2,
  "data": {"collections": {"guests": {"read": "member", "write": "author"}}},
  "capabilities": {"profile": {"email": false}}
}
```

`data` and `capabilities` are optional. Review lists each capability in its question. Name only the capabilities that the page needs. A change from version 1 to version 2 is a new declaration, so Review asks each person again. `await window.artifactServer.capabilities()` returns the names that the page can use. In the public viewer, only `downloads` and `files` are available.

### The person

| Call | Result |
| --- | --- |
| `profile.me()` | `{visitorId, name, role}`. `role` is `manager` or `member`. |
| `profile.find(text)` | Up to 20 people `{visitorId, name}`. The text needs at least 2 characters. |
| `profile.get(visitorIds)` | `{visitorId, name}` for up to 100 IDs, such as the `author` of each document. |

```js
const {data, profile} = window.artifactServer;

const {documents} = await data.shared("guests").list();
const people = await profile.get(documents.map(({author}) => author));
```

- A page finds only people who accepted the current declaration of the same artifact. Show a neutral text for an ID without a name.
- With `"email": true`, Review has a separate question for the email address. `me()` has the field `email` only if the person accepted it. `find` and `get` never return an email address.

### Files to save

With `"downloads": {}`, a page offers a file to the person:

```js
await window.artifactServer.downloads.save({
  name: "report.csv",
  content: "name,total\r\nAda,3\r\n",
  mediaType: "text/csv",
});
```

- `content` is a string or a `Blob` of at most 50 MiB. The saved file has the same bytes. `mediaType` is optional.
- Review shows the name, the type, and the size, and the person confirms each file. The promise then resolves with `{name, size}`.
- Review removes path separators and control characters from the name.
- `declined` means that the person did not save the file. After 3 refusals in a row, each call fails with `declined` until the person opens the artifact again.
- Only one confirmation can be open. A second one fails with `conflict`.
- The button that accepts works after the question is visible for 800 milliseconds.
- It also works in the public viewer. An artifact with a public link and `downloads` opens in the viewer.

### Files in the artifact

With `"files": {"read": "member", "write": "author"}`, a page stores files, such as photos, in the artifact. The levels are the ones of a shared collection.

```js
const {files} = window.artifactServer;

const {id} = await files.upload(input.files[0]);
image.src = files.url(id);
```

| Call | Result |
| --- | --- |
| `files.upload(blob, {name})` | `{id, name, mediaType, size, sha256, author, createdAt}`. `name` is optional for a `File`. |
| `files.list({limit, cursor})` | `{files, nextCursor}`, with the newest file first. A page has 50 files by default and at most 200. |
| `files.delete(id)` | `{existed}`. |
| `files.url(id)` | The address of the file for `<img>`, `<video>`, `<audio>`, or `fetch`. It is not a promise. |

- Store the ID in a document, not the address. The address changes when the person opens the artifact again.
- One file has at most 32 MiB, or 20 MiB on Cloudflare. An operator can set a lower limit. An artifact has at most 5,000 files with a total of 1 GiB, or 100 MiB on Cloudflare.
- Images, audio, video, PDF, and plain text open in the browser. The browser downloads each other type. An HTML file never runs.
- The server refuses an SVG file with a script, an event attribute, `foreignObject`, or an external reference. The code is `file_refused`.
- With `write` `author`, a person can delete only the files that they uploaded. The owner and the administrators can delete each file.
- With `read` `public` and a public link, a person without an account can list and see the files.
- A text or data file, such as `.md`, `.csv`, `.tsv`, or `.json`, gets the type of its name if the browser gives no reliable type. An agent then reads it as text.
- Read such a file in the page with `await (await fetch(files.url(id))).text()`. Its content is data of another person: set it with `textContent`, or sanitize the HTML that a Markdown library makes from it. For a CSV file from Excel, use `arrayBuffer()` and `new TextDecoder("windows-1252")` if the text is not UTF-8.
- An uploaded file belongs to the artifact and not to a version.

### Comments

With `"comments": {}`, a page can start a comment in Review:

```js
await window.artifactServer.comments.propose({
  body: "The total looks wrong.",
  element: document.getElementById("total"),
});
```

- `comments.propose({body, element})` shows the text to the person, who can change it. Review stores it only after the person posts it, with the person as author. The result is `{stored: true}`. The comment has the note **Proposed by the page**.
- `comments.open({element})` opens the empty comment field of Review. It returns `null` when the field is open. The page cannot learn whether the person posts a comment.
- `element` is an element of the page, and the comment has a mark there. Without it, the comment is on the whole version. Give the element an `id` that stays the same. An element without an `id` and without a text fails with `invalid_request`.
- The page cannot read, change, or resolve a comment.
- `declined` means that the person did not post the comment. `access_denied` means that the person cannot comment, for example in an archived project.

### New versions

With `"publish": {}`, a page can publish a new version of its own artifact:

```js
const address = new URL("data.json", document.baseURI);
const list = await (await fetch(address)).json();
list.push("One more line");
await window.artifactServer.publish.save({
  files: [{path: "data.json", text: JSON.stringify(list, null, 2)}],
});
```

- `files` has 1 to 50 text files with at most 1 MiB together. `mediaType` is optional. `remove` is a list of paths that the new version does not have. Each other file stays the same.
- Review shows each added, changed, and removed file with its changed lines. The person accepts or refuses all of them together.
- The result is `{number, versionId}`. Review then opens the new version, so the page starts again.
- The person is the publisher. The version and its activity state that the page made the change.
- `conflict` means that the page does not show the current version. Open the artifact again.
- Do not publish `document.documentElement.outerHTML`. Review adds elements to the open page, and they do not belong in the file.
- The page cannot change its declaration, its visibility, its name, or its tags. Use documents for data that many people change.

### People who have the page open

With `"presence": {"topics": ["wave"]}`, a page shows who has it open and sends temporary events to the other open pages. Add `"profile": {}` to get the names:

```js
const {events, presence} = window.artifactServer;

const stop = presence.watch((people) => showPeople(people));
await presence.set({editing: "title"});

events.on("wave", (value, {visitorId}) => showWave(value, visitorId));
await events.send("wave", {text: "Hello"});
```

- `presence.watch` receives an array of `{visitorId, name, state}`, first the current people and then each change. The array contains the person who uses the page. `name` needs the `profile` capability.
- `presence.set` replaces the state of the person. The state is a JSON object of at most 1 KiB. A person with two open tabs has one entry, and the last state applies. Do not set an empty state when the page starts, because it erases the state of the other tab. Use the state for something that lasts, such as a raised hand, and an event for something that happens one time.
- `events.on` receives the events of one topic that other open pages send. The page does not receive its own events. The declaration names at most 20 topics.
- An event has a JSON value of at most 4 KiB. One person can send 60 events in 60 seconds in one artifact. One more fails with `rate_limited`.
- Changes and events arrive after 1 to 2 seconds. An event can be lost, and a page that opens later does not get it. Store in a document each thing that must stay.
- A person appears after the page first calls `presence.watch`, `presence.set`, or `events.on`. The person disappears at most 30 seconds after the page closes, the browser tab is hidden, or the access ends. When the tab is visible again, the person returns with the last state that this page set.
- `presence.watch` and `events.on` return a function that ends them. Both take `onError` as the last parameter, as [`watch`](#show-the-changes-of-other-people) does.

### Messages to an agent

With `"presence": {"agent": true}`, a page proposes a message to an agent:

```js
await window.artifactServer.agent.send({text: "Publish the list with the new prices."});
```

- The text has at most 2,000 characters. Review shows the complete text. The person selects one of the connected agents and sends the message, or refuses it.
- The result is `{sent: true}`. The call fails with `declined` if the person refuses, and with `unavailable` if no agent is connected.
- The page does not learn the name of the agent and gets no answer. Ask the agent in the text to do something that the person can see, such as a new version, a document, or a reply to a comment.
- The agent gets the message from its mailbox. See [Messages from a page](mcp.md#messages-from-a-page).

### Questions to your agent

With `"questions": {}`, a page asks an agent of the person and gets the answer:

```js
const {text, value} = await window.artifactServer.agent.ask({
  text: "Give each of these names a category: rice, soap, bread.",
  schema: {type: "object", additionalProperties: {type: "string"}},
});
```

- The server calls no model. The agent of the person answers, for example Claude Code, Claude Desktop, Codex, or OpenCode. The person sees the complete question, selects the agent, and confirms each question.
- `text` and `schema` have at most 16 KiB each. `schema` is optional. With a schema, the answer is JSON, and `value` has it. Without a schema, `value` is `null`. A schema with `$ref`, `pattern`, or `patternProperties` is refused.
- The answer can take minutes. Show that the page waits, and keep the rest of the page usable. Show the answer as text, not as HTML.
- `agent.ask(question, {signal})` ends when its `AbortController` aborts, and the question is canceled.
- `reference` is an optional text of at most 200 characters for the page alone, for example the ID of a row. The answer and `agent.questions()` return it, and the agent does not get it.
- If the page closes, the question continues. `agent.questions()` returns the questions of the person in this artifact, with `id`, `reference`, `state`, `text`, `createdAt`, and `answer`. `state` is `waiting`, `reading`, `answered`, `failed`, or `canceled`. `agent.cancel(id)` cancels one of them.
- A person can have 5 open questions and send 30 questions per hour in one artifact. The server keeps a question for 24 hours after its end. Store what must stay in a document.
- Only the person who asked can read the question and the answer with `agent.questions()`.

The call fails with `declined` if the person refuses, `unavailable` if no agent of the person is connected, and `failed` if the agent could not answer or was not connected for 15 minutes. To connect an agent, see [Questions from a page](mcp.md#questions-from-a-page).

### Files of other artifacts

With `"projectFiles": {"artifacts": ["art_example"]}`, a page reads the current files of up to 20 other artifacts of the same project:

```js
const {projectFiles} = window.artifactServer;

const {files, versionId} = await projectFiles.list("art_example");
const {content, nextOffset} = await projectFiles.read("art_example", "data.json");
const data = JSON.parse(await content.text());
```

| Call | Result |
| --- | --- |
| `projectFiles.list(artifactId)` | `{name, number, versionId, files}`. Each file has `path`, `mediaType`, `size`, and `sha256`. |
| `projectFiles.read(artifactId, path, {offset})` | `{content, mediaType, offset, nextOffset, size, sha256, versionId}`. `content` is a `Blob` of at most 1 MiB. |

- To read a larger file, call `read` again with `offset: nextOffset` until `nextOffset` is `null`. Join the parts with `new Blob(parts)`. If `versionId` changes between two parts, start again.
- The server uses the access of the person who has the page open. `not_found` means that the file does not exist, or that this person cannot open the other artifact. The page cannot tell these cases apart.
- Review names the artifacts that the person can open. It only counts the others.
- The declaration accepts IDs that do not exist. Read `runtime.projectFiles` in the result of `artifact_get` to see which ones you can open.
- The page can store what it reads in its own documents, and other people can then read it there. Do not copy the content of a restricted artifact.

### The panels of Review

With `"interface": {"hide": []}`, `interface.open(panel)` opens the panel `share`, `comments`, or `people` of Review. `people` shows who can open the artifact. `connect` opens the steps that connect an AI, and `compare` opens the comparison with Claude Artifacts.

`hide` names the panels whose Review buttons are hidden, for example `{"hide": ["share", "comments"]}`. Draw your own buttons for them. The person can select **Show the buttons** to get them back. Review hides no button while it shows a file that is not an HTML page.

### The camera, the microphone, speech, and movement

With `"device": {"use": ["camera", "microphone", "speech", "motion"]}`, Review uses the device for the page. Name only the functions that the page needs. The page itself has no permission, so `getUserMedia` fails there.

| Call | Result |
| --- | --- |
| `device.takePhoto()` | One JPEG image as a `Blob`, at most 10 MiB. |
| `device.recordAudio({maximumSeconds})` | One recording as a `Blob`, at most 300 seconds. The type depends on the browser. |
| `device.listen({language})` | `{text}` from speech. |
| `device.watchMotion(callback)` | `{stop}`. `callback` gets each movement, and `null` at the end. |
| `device.request(names)` | One of `granted`, `denied`, or `unavailable` for each name. |

- Review shows its controls above the page. The person accepts each result before the page gets it.
- A photo has no place and no time of the camera, because Review makes a new image.
- Speech recognition is a function of the browser, and the browser can send the audio to a service of its vendor. Review states this. Artifact Server receives no audio.
- `declined` means that the person or the browser refused. `unavailable` means that the browser or the device does not have the function. A computer usually has no motion sensor. Give another way to enter the data.
- A browser gives the camera and the microphone only to an HTTPS address and to `localhost`.

### Read text aloud

A page reads text aloud with `window.speechSynthesis`, a function of the browser. It needs no capability and no consent, and Artifact Server receives no text and no audio.

```html
<button id="read" type="button" hidden>Read aloud</button>
<button id="stop" type="button" hidden>Stop</button>
<p id="text">Good morning.</p>
<script>
  const speech = window.speechSynthesis;
  const read = document.getElementById("read");
  const stop = document.getElementById("stop");
  const findVoice = () => {
    const voices = speech.getVoices().filter(({lang}) => lang.startsWith("en"));
    return voices.find(({localService}) => localService) ?? voices[0];
  };
  const showRead = () => { read.hidden = findVoice() === undefined; };
  if (speech) {
    showRead();
    speech.addEventListener("voiceschanged", showRead);
  }
  read.addEventListener("click", () => {
    const part = new SpeechSynthesisUtterance(document.getElementById("text").textContent);
    part.voice = findVoice();
    part.lang = part.voice.lang;
    part.addEventListener("start", () => { stop.hidden = false; });
    part.addEventListener("end", () => { stop.hidden = true; });
    part.addEventListener("error", () => { stop.hidden = true; });
    speech.cancel();
    speech.speak(part);
  });
  stop.addEventListener("click", () => speech.cancel());
</script>
```

- The voices come from the browser and the operating system. The list can be empty when the page loads, and some computers have no voice. Keep the text visible.
- A voice with `localService` `false` sends the text to a service of its vendor. The example prefers a local voice.
- `speak` works only after the person selects something in the page.
- `cancel` causes an `error` event and no `end` event.
- Review ends the reading when the person leaves the page.

### Links to other sites

A link to another site needs no capability. After a click, Review shows the complete address, and the person confirms it. The address then opens in a new tab.

- The rule applies to `http`, `https`, and `mailto` addresses.
- After 3 refusals in a row, Review opens no link until the person opens the artifact again.
- Use `target="_blank"` for each link, because the public viewer needs it. The public viewer asks no question.

## Install a page as an app

A person can install an artifact as an application of the browser. It opens in its own window with the name of the artifact. No declaration is necessary, and an artifact without data has the same function.

1. In Review, open **Share** and select **Open as an app**.
2. Select **Install as an app**. The button appears only if the browser offers the installation. Some browsers have this function only in their own menu.

The window shows the current version. The person signs in as in Review, and the page has the same consent, limits, and confirmations. The controls of Review start hidden at the bottom of the window. The application does not work offline.

To set the icon, publish a square PNG file `app-icon.png` in the root directory of the artifact. Each side has 192 to 1,024 pixels, and the file has a maximum of 256 KiB. Without this file, the icon is the first letter of the name on a color.

## Share data without an account

A person without an account can read a collection with `read` `public`:

1. Declare the collection, for example `"news": {"read": "public", "write": "manager"}`.
2. Give the artifact a public link.
3. Share the artifact link, `/artifacts/:artifactId`. For a person without an account, it opens the public viewer at `/view/:artifactId`. A signed-in person gets the page in Review.

In the viewer, a page can call `list`, `query`, `get`, and `watch` for `public` collections, and `files.list` and `files.url` if `files` has `read` `public`. `query` fails with `too_large` if the collection has more than about 4,000 documents or 4 MiB. `whoami` returns `{visitorId: null, manager: false}`, also for a signed-in person. Each other operation fails with `access_denied`, so show the controls that write only if `visitorId` is not `null`. Open links to other sites in a new tab with `target="_blank"`.

If a part of the page needs a sign-in, the viewer shows the link **Open in Artifact Lib**. Examples are a collection with `read` `member` and a collection that members can write. On a server that `artifactserver start` runs, each person on the same computer opens Review as the owner, without a sign-in, and the text next to the link says so. The artifact link always opens Review for a person who is signed in and can see the artifact.

Everyone who has the link can read each document of a `public` collection. If you remove the public link, the viewer and its data stop.

A reverse proxy that requires a sign-in must allow `/artifacts/*`, `/view/*`, `/api/v1/public/*`, `/assets/*`, `/favicon.svg`, and the content hosts without one.

## Handle a failure

A failed promise has an error with one of these codes in `code`:

| Code | Cause |
| --- | --- |
| `consent_required` | The person did not allow the data. The person can change the answer in **Details**, with **See and change**. In the full-screen view, **Details** is in **More**. |
| `declined` | The person refused the confirmation, or refused the last 3 confirmations. |
| `unavailable` | The page is not in Review or in the public viewer, the artifact has no declaration, the preview in Review opened another page, or the artifact is not available any more. |
| `not_declared` | The declaration does not name the collection, the personal area, the capability, or the topic. |
| `access_denied` | The access level does not allow the operation. |
| `not_found` | The document or the file does not exist, or the person cannot open the other artifact. |
| `file_refused` | The server does not store this SVG file, because it can run code or load another resource. |
| `conflict` | `expectedRevision` is not the current revision, the page does not show the current version, or another confirmation is open. |
| `quota_exceeded` | The artifact or the installation has no space for the write. |
| `rate_limited` | The person made too many writes in this minute, or sent too many events in the last 60 seconds. Try again after a minute. |
| `limit_reached` | The page already has 20 watches. |
| `too_large` | The document, the file, or the request is too large, or a query in the public viewer must read too many documents. |
| `invalid_request` | A name, an ID, a value, or an option is not valid. |
| `failed` | Another failure occurred. |

## Limits of a page with data

These limits apply in Review. A `<form>` checks its fields and its `submit` event occurs, but the form sends nothing to an address. `localStorage` and `sessionStorage` keep values only until the page closes. `navigator.clipboard.writeText` works after a click. `alert`, `confirm`, and `prompt` do not work there. A download link of the page does not work, so use [`downloads.save`](#files-to-save).

A page of an artifact with a declaration can load images and media only from the files of its own version, its [uploaded files](#files-in-the-artifact), `data:`, and `blob:`. It cannot embed a page of another artifact, and `fetch` reads only its own content host. Publish each image with the artifact.

### Public hosts for code and fonts

Each page in Review can load scripts, styles, and fonts from these public hosts, with or without a declaration:

| Host | Scripts | Styles | Fonts |
| --- | --- | --- | --- |
| `fonts.googleapis.com` | | Yes | |
| `fonts.gstatic.com` | | | Yes |
| `cdnjs.cloudflare.com`, `cdn.jsdelivr.net/npm/`, `unpkg.com` | Yes | Yes | Yes |
| `cdn.jsdelivr.net/pyodide/`, `cdn.jsdelivr.net/gh/python-visualization/` | Yes | | |
| `cdn.tailwindcss.com`, `code.jquery.com`, `cdn.plot.ly` | Yes | | |

The browser of the reader contacts these hosts directly, so a host receives the IP address of the reader and the address of the file. A page can put text in that address. A page with a harmful script can therefore send stored data to a listed host. Allow the data only for a page that you trust. The installation itself needs no internet connection: without one, the page shows its fallback fonts and has no external library.

### Fonts of the server

Each page can use eight font families that the server delivers from its own content host. They need no internet connection and no declaration:

```html
<link rel="stylesheet" href="/.artifactserver/fonts/fonts.css">
```

The families are Archivo, Barlow Condensed, Courier Prime, Fraunces, IBM Plex Mono, IBM Plex Sans, Nunito Sans, and Source Serif 4. Each one has the SIL Open Font License 1.1. The license texts are at `/.artifactserver/fonts/licenses.txt`. The built-in browser of Claude Desktop does not load these files from a local server. See [Connect each AI app](./mcp-clients.md).

### Base style sheet of the server

Each page can use the base style sheet of the page guides. It has styles for text, tables, rows, states, and controls, in a light and a dark theme:

```html
<link rel="stylesheet" href="/.artifactserver/kit/1.css">
```

The rules of the page win over it. The content of `1.css` never changes. The guide [`kit`](../skills/artifact-design/references/kit.md) has the variables and the classes. A copy of the page outside the server does not have this style sheet.

Review connects the first page that it opens. If the page navigates to another page, or reloads itself, the new page has no connection. Open the artifact again to connect.

Documents do not belong to a version. A new version reads the documents that earlier versions wrote. If a person uses the page in Interact mode when you publish, Review opens the new version and puts the typed values in the controls with the same `id` or `name`. Keep these names in the new version. Other state of a script starts again. See the [artifact runtime specification](../project/spec/artifact-runtime-spec.md) for the access levels and the complete contract.
