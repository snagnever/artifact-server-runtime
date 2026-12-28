# Artifact runtime capabilities

**Status:** Queries (`RTM-008`), batches (`RTM-009`), nested paths and roles (`RTM-010`), the write rate and the installation quota (`RTM-011`), live updates (`RTM-012`), version 2 of the declaration (`RTM-013`), the person (`RTM-014`), downloads and the interface (`RTM-015`), the device (`RTM-016`), uploaded files (`RTM-017`), comments (`RTM-018`), publication (`RTM-019`), presence and events (`RTM-020`), and project files (`RTM-021`) are implemented. Each other requirement of this document is specified.
**Owner:** Artifact runtime
**Companion documents:** [Artifact runtime data](./artifact-runtime-spec.md), [Agent tools](./agent-tools-spec.md), [Runtime services](./artifact-runtime-services-spec.md), [Conformance ledger](./conformance.yml), [Decision 0039](./decisions/0039-agent-text-tools-and-page-capabilities.md)

## Outcome

A page queries its documents, changes several of them together, and shows the changes of other people without a reload. With the consent of the person, it also uses names, files, a photo, a comment, a new version, and presence.

This document extends [Artifact runtime data](./artifact-runtime-spec.md). The terms, the visibility gate, the consent check, the message validation, and the errors of that document apply here.

## Part 1: Complete data

### Query

`data_query` and `POST /api/v1/artifacts/:artifactId/data/:scope/:collection/query` return the documents that match all conditions. The page uses `shared("name").query({where, orderBy, limit, cursor})`.

| Field | Rule |
| --- | --- |
| `where` | 0 to 10 entries of `{field, op, value}`. |
| `orderBy` | Optional `{field, direction}`. `direction` is `asc` or `desc`. The default order is the document ID. |
| `limit`, `cursor` | The rules of a list of documents. |

- `field` is a path of 1 to 4 keys, such as `["address", "city"]`. A key has 1 to 64 characters. The names `$id`, `$author`, `$createdAt`, and `$updatedAt` select a field of the document record.
- `op` is `eq`, `ne`, `lt`, `lte`, `gt`, `gte`, `in`, `contains`, or `exists`. `in` accepts 1 to 20 values. `contains` finds a value in an array.
- `value` is a string of up to 1,024 characters, a finite number, a Boolean, or `null`. `exists` accepts a Boolean.
- A comparison matches only values of the same JSON type. A field that is absent matches only `exists` with `false`. This rule also applies to `ne`.
- Numbers compare as 64-bit floating-point numbers. Strings compare by code point, which is the order of their UTF-8 bytes.
- A string sorts by its first 256 UTF-16 code units, because the cursor contains the last order value. Conditions compare the complete string.
- The order of types is `null`, `false`, `true`, numbers, and strings. Documents with an object, an array, or no value in the order field come last in both directions. The document ID decides between equal values, in ascending order.
- A cursor belongs to one query. The server refuses it with another query.
- The server refuses an invalid query or cursor with `INVALID_DOCUMENT`.

The page of results has the size limit of a list. The three databases return the same documents in the same order. A query needs the read access of the collection.

The server reads the collection in ID order, 1,000 documents or 1 MiB at a time, and compares the values itself. The JSON functions of SQLite and Postgres differ in their types and their text order, and Postgres refuses some valid characters. No index exists, so a query can read all documents of the collection. A query without `orderBy` stops when its page is full. The reads are not one snapshot: a document that changes during a query appears in one of its two states. A document whose order value changes between two pages can appear twice or not at all.

On 2026-12-26, a query with an order over 12,000 documents of 4 KB took about 0.25 seconds on SQLite on a cloud machine. This is a measurement and not a limit.

A query without an account makes at most 4 such reads. If more documents remain, it fails with `DOCUMENT_TOO_LARGE`. The public viewer uses `POST /api/v1/public/artifacts/:artifactId/data/shared/:collection/query`.

### Batch

`data_batch` and `POST /api/v1/artifacts/:artifactId/data/batch` apply 1 to 50 writes in one transaction. All writes succeed, or none does.

- A write is `set`, `merge`, `delete`, or `replace_text`, with a scope, a collection, a document ID, and `expectedRevision`. The access rules of a single write apply to each entry.
- Two entries of one batch cannot name the same document.
- The values and the texts together have a maximum of 1 MiB.
- An error has the `index` of the entry that failed. The first entry has index 0. The error has the code of the same single write.
- The quota applies to the result of the batch. If the result exceeds the quota, the index names the first entry that does not fit after each deletion and each reduction.
- Each entry that changes a document takes one revision. The deletions take the first revisions, and the writes take the next ones. Each group keeps the order of the batch.
- The answer has one result for each entry, with the new revision and whether the document existed before.
- Only a browser session can leave out `expectedRevision`. Each batch needs an idempotency key, also over HTTP. The server keeps the result for 24 hours. An exact retry returns it, and does not write again. After 24 hours, the revisions prevent a second write.

`replace_text` changes one string field of a document. It accepts `field`, `oldText`, and `newText`, and `oldText` must occur exactly once. `field` is a list of 1 to 4 keys, as in a query. The caller needs read access also, because the failures `TEXT_NOT_FOUND` and `TEXT_NOT_UNIQUE` tell something about the text. MCP `data_replace_text` applies one such write.

The CLI command `artifactserver data import <directory> --artifact <id> --collection <name>` writes each `.json` file of a directory as one document. The file name without its extension is the document ID. The CLI sends batches, and it reports each batch that succeeded if a later one fails. An existing document stops the import, unless the person adds `--replace`. MCP accepts no path.

### Path rules

A version 2 declaration can use a nested collection path. A path has 1 to 3 collection names, with a document segment between them:

```json
{
  "version": 2,
  "data": {
    "personal": true,
    "collections": {
      "boards": {"read": "member", "write": "manager"},
      "boards/{board}/cards": {"read": "member", "write": "member"}
    }
  }
}
```

- A segment in braces matches each document ID. Its name documents its use.
- The caller names the collection with the real ID, such as `boards/roadmap/cards`.
- One path pattern matches a collection or none does. The server refuses a declaration with two patterns that match the same path. Two patterns match the same path if they differ only in the names in braces.
- A document segment without braces is not valid in a declaration. Version 1 accepts no nested path.
- A personal area accepts each valid nested path, because the declaration does not name personal collections.
- An HTTP route has the path with its `/` separators, such as `/data/shared/boards/roadmap/cards/first`. An even number of segments after the scope selects a document.
- A rule does not apply to the paths below it. An undeclared path fails with `RUNTIME_NOT_DECLARED`.
- Deletion of a document does not delete the collections below it.
- `data_list` without a collection names a nested collection with its real path, and only after it has a document.

### Roles, rules, and use

| Tool | Result |
| --- | --- |
| `data_rules` | The access levels of each collection, and what the caller can do in it. |
| `data_usage` | The size and the number of documents for each shared collection, the totals for personal documents, and the limits. |
| `data_whoami` | The visitor ID and the role of the caller. |

- `data_usage` names the collections that the caller can read. A nested path has the total of all its collections. If the declaration no longer names a path, a manager gets it with `{}` for each document ID and with `declared: false`.
- `data_usage` also has the total of the artifact and each value of the limits, so that an agent can plan its writes.
- The visitor ID of `data_whoami` is `null` before the first write or the first answer of the caller.

A read, a write, or `data_rules` accepts `asRole` with `member` or `public`. Over HTTP, `asRole` is a query parameter. The server then applies the rules of that role, and gives the same answer as it gives to such a caller:

- The visibility gate and the capability of the credential apply first to the real caller.
- `asRole` only reduces access. No value selects the role of a manager.
- With `member`, the principal does not change. A manager remains the author of the documents that they created.
- With `public`, the artifact needs a public link. The personal area and each write are refused, and a query has the limit for reads without an account.
- A write with `asRole` is real if the lower role allows it.
- The list, the upload, and the deletion of uploaded files also accept `asRole`, with `member` only. The content host still delivers each file with the access of the person.

A manager can use the page as a member with **View as member** in the Details panel of Review, under **Advanced**. The page opens again, and it gets the rules and the role of a member. Review shows this state above the page until the manager ends it or opens another artifact. The panels of Review keep the access of the manager.

### Rate limit and installation quota

| Limit | Default | Variable |
| --- | --- | --- |
| Writes per minute for one principal in one artifact | 300 | `ARTIFACT_SERVER_DOCUMENT_WRITES_PER_MINUTE` |
| Total size for the installation | 10 GiB, and 250 MiB on Cloudflare | `ARTIFACT_SERVER_DOCUMENT_INSTALLATION_LIMIT_BYTES` |

- Each entry of a batch is one write. A deletion is a write. A refused write also counts.
- The lowest value of the rate is 50, because a batch can have 50 writes.
- A write above the rate fails with `DATA_RATE_LIMITED`, HTTP 429, a `Retry-After` header, and the page code `rate_limited`. The error has the same time in `retryAfterSeconds`. A batch above the rate changes nothing.
- The database keeps the count of each minute, so several replicas use one limit. If the clock of one replica is already in the next minute, the other replicas also use that minute.
- `artifactserver data import` waits for the retry time and then sends the same batch again.
- A write above the installation quota fails with `DATA_QUOTA_EXCEEDED`. The server compares the sum of the artifact counters in the transaction of the write. Writes that run at the same time in different artifacts can exceed the limit by their own size.

### Live updates

Each change of a document, including a deletion, increases the revision counter of the artifact. The server stores the last revision of each collection. It keeps the entry of a collection without documents for the next 1,000 revisions of the artifact.

`GET /api/v1/artifacts/:artifactId/data/changes?after=REVISION&wait=SECONDS` returns `{revision, collections}`. `collections` names each collection with a later revision that the caller can read. Each entry has `scope` and `collection`. It names personal collections only to their person. It contains no document.

- Without `after`, the answer has the current revision and no collection.
- `collections` is `null` if `after` is more than 1,000 revisions old, or later than the current revision. Then each collection can have a change.
- `wait` is 0 to 25, and 0 is the default. The server answers at the first change that the caller can read, or when the time ends. A change that the caller cannot read does not end the wait.
- A server that stops answers each request that waits.
- The route accepts `asRole`.
- The server reads the counter once per second while a request waits. No replica needs a message from another replica.
- The server checks the session, the consent, the visibility gate, and the declaration again before each answer. A caller that lost access gets the answer for that state, and no name of a collection.
- Review keeps one request open for each artifact that has a watch. It stops while the browser tab is hidden, and it reads once when the tab is visible again.
- Review waits 1 second between an answer and the next request.
- After a failure, Review waits 1 second, and then twice as long after each new failure, up to 60 seconds. A lost session is such a failure, because the person can sign in again.
- If the server refuses the changes because of the consent, the declaration, or the access, Review ends every watch of the page.

The page uses `shared("votes").watch(options, callback, onError)`. `options` is a query without a cursor. The script calls `callback` with the first result and after each change of the collection. It returns a function that ends the watch. It calls `onError` if the watch cannot start or if it ends without a call of the page. A page has a maximum of 20 watches, and one more fails with `limit_reached`. An agent has no watch tool, because `data_query` with `$updatedAt` gives the changed documents.

The public viewer reads `GET /api/v1/public/artifacts/:artifactId/data/changes?after=REVISION` every 10 seconds while the page is visible. This route does not wait and names only `public` collections.

## Part 2: Page capabilities

### Declaration and consent

```json
{
  "version": 2,
  "data": {"personal": false, "collections": {}},
  "capabilities": {
    "profile": {"email": false},
    "downloads": {},
    "interface": {"hide": ["share", "comments", "people"]},
    "device": {"use": ["camera", "microphone", "motion", "speech"]},
    "files": {"read": "member", "write": "author"},
    "comments": {},
    "publish": {},
    "presence": {"topics": ["cursor"], "agent": true},
    "projectFiles": {"artifacts": ["art_example"]}
  }
}
```

- Version 1 declarations stay valid, with the same meaning and the same hash.
- In version 2, `data` and `capabilities` are optional. The stored declaration states each default. An absent capability is not available to the page.
- The server refuses a capability that it does not implement. `artifact_capabilities` lists the available ones in `artifactRuntime.capabilities`.
- Review lists each capability in the consent request, one line for each, in words that describe its effect. **See details** in the request shows the complete rules, with the name of each collection.
- The page reads the available names from `window.artifactServer.capabilities()`. A call of another capability fails with `not_declared`.
- Each capability call goes through the port of the page. Review does the work and uses the session of the person. The server checks each route again.

Some actions need a confirmation each time. Review shows the confirmation outside the page, and it shows the exact content. The page cannot open two confirmations at once. After 3 refusals in a row, Review refuses that capability until the person opens the artifact again. A refused confirmation fails with `declined`. A second confirmation, or a request to open a panel while a confirmation is open, fails with `conflict`.

The consent request and each confirmation have these rules for the answer of the person:

- The button that accepts works after the question stays visible in one place for 800 milliseconds. A question that moves starts this time again. The person can refuse at any time.
- A key that the person holds down does not post a proposed comment.
- Review shows each character that a person cannot see as its code, such as `\u{ad}`. This includes the characters that change the direction of the text. The server removes the same characters before an agent gets the text of a page or the schema of its answer. One list decides for both: `src/core/hidden-text.ts`.
- An invisible character stays only as a part of an emoji, or between two letters of a script that joins its letters.
- A proposed comment opens in its field without invisible characters.

| Capability | Confirmation each time | Public viewer |
| --- | --- | --- |
| `profile` | No. The email address has its own answer. | Not available |
| `downloads` | Yes | Available |
| `interface` | No | Not available |
| `device` | Yes | Not available |
| `files` | No | Reads, if `read` is `public` |
| `comments` | Yes | Not available |
| `publish` | Yes | Not available |
| `presence` | No. A message to an agent needs one. | Not available |
| `projectFiles` | No | Not available |

A capability that is not available in the public viewer fails with `access_denied` there.

### Person

`profile.me()` returns `{visitorId, name, role}`. `role` is `manager` or `member`. `profile.find(text)` and `profile.get(visitorIds)` return `{visitorId, name}`.

- A page finds only people who accepted the current declaration of the same artifact. It does not find a person who refused, did not answer, or left the installation.
- `find` needs at least 2 characters and returns a maximum of 20 people. `get` accepts up to 100 IDs.
- With `email: true`, the consent request has a separate question for the email address. The person can refuse it and accept the rest. `me()` then has no `email` field. `find` and `get` never return an email address.
- `GET /api/v1/artifacts/:artifactId/people/me` serves `me`. `POST /people/find` accepts `{text}`, and `POST /people/get` accepts `{visitorIds}`. A search uses `POST`, so no name reaches an address or an access log. Both return `{people}`.
- `PUT /runtime/consent` accepts `email` with the answer to the separate question. `GET /runtime` returns it as `emailGranted`.
- Without the capability, `whoami` continues to return only the visitor ID and the manager state.
- MCP `data_profiles` returns the names for visitor IDs under the same rules. Its result has the notice for visitor content.

### Downloads and interface

`downloads.save({name, content, mediaType})` offers one file to the person. `content` is a string or a `Blob` with a maximum of 50 MiB. Review shows the name, the type, and the size. It removes path separators and control characters from the name. The saved file has the same bytes as `content`. The call returns `{name, size}`. The public viewer has the same confirmation. A public artifact with this capability opens in the viewer, because the version address has no connection.

`interface.open(panel)` opens the panel `share`, `comments`, or `people` of Review. `interface.hide` in the declaration hides the Review buttons for these panels. The page then draws its own buttons. The person can always show the Review buttons again. `people` shows the access to the artifact. Review hides buttons only while it shows an HTML page. Review never hides the consent state, a confirmation, or the way to leave the artifact.

### Device

The page gets no browser permission. Review uses the device and gives the result to the page.

| Call | Result |
| --- | --- |
| `device.takePhoto()` | One JPEG image that the person took and accepted, with a maximum of 10 MiB. |
| `device.recordAudio({maximumSeconds})` | One recording that the person ended and accepted, with a maximum of 5 minutes. |
| `device.listen({language})` | The text that the browser recognized. |
| `device.watchMotion(callback)` | Movement and orientation, up to 30 times per second, until the page ends it or the person closes it. A page has one watch at a time. |
| `device.request(names)` | Asks for the browser permissions before the first use. |

- Review shows that the camera, the microphone, or the motion sensor is active. It ends the use when the person leaves the artifact.
- A browser can send speech to a service of its vendor. Review states this before the first use. The Artifact Server receives no audio.
- A call fails with `unavailable` if the browser or the device does not have the function. It fails with `declined` if the browser does not allow the function.
- The content policy of Review allows `blob:` for media, so that the person can hear a recording before the page gets it.
- Each content policy and permission policy of the page frame stays as it is.

### Uploaded files

A file belongs to the artifact, not to a version. It has a random ID, a name, a media type, a size, a SHA-256 fingerprint, the visitor ID of its author, and a time.

| Limit for one artifact | Default | Cloudflare default |
| --- | --- | --- |
| Size of one file | 32 MiB | 20 MiB |
| Files | 5,000 | 5,000 |
| Total size | 1 GiB | 100 MiB |

`ARTIFACT_SERVER_FILE_SIZE_LIMIT_BYTES`, `ARTIFACT_SERVER_FILE_COUNT_LIMIT`, and `ARTIFACT_SERVER_FILE_TOTAL_LIMIT_BYTES` change the limits.

- `files.upload(blob, {name})`, `files.list({cursor})`, `files.delete(id)`, and `files.url(id)` are the page calls. The access levels of a shared collection apply to `read` and `write`.
- The page shows a file at `/.artifactserver/files/ID` on its own content host. The content policy of the page already allows that host. The lease of the page authorizes the read, and the host stays read-only.
- `POST /api/v1/artifacts/:artifactId/files` stores the body of the request. The header `X-File-Name` has the name with percent-encoding, so that the name is not in an access log. `GET` on the same address lists the files, and `DELETE` on `/files/:fileId` deletes one.
- With `read` `public` and a public link, a person without an account can list and open the files.
- Only images, audio, video, PDF, and plain text open in the browser. The server sends each other type as a download with `application/octet-stream`. Each answer has `nosniff` and a content policy that allows no script.
- The server refuses an SVG file with a script, an event attribute, `foreignObject`, or an external reference. The error is `FILE_REFUSED`. It does not change a file. The check accepts only well-formed SVG in UTF-8, without entities.
- A file has the media type that the page or the agent declares. A browser often gives no type for `.tsv` or `.jsonl`, and with Excel on Windows it gives `application/vnd.ms-excel` for `.csv`. For `application/octet-stream`, `application/vnd.ms-excel`, or no type, the server uses the name of a data file: CSV, TSV, JSON, JSON lines, GeoJSON, XML, Markdown, or plain text. The name never gives another type, such as HTML, SVG, or JavaScript. `file_read` applies the same rule to a file from before this rule.
- The server does not change the bytes and does not decode a text that is not UTF-8. `file_read` returns such a text as `base64`.
- The database enforces the limits as it does for documents. A file above a limit leaves no record. The server reserves the record and the space before it stores the bytes, and removes both after a failure.
- Deletion of a file or of the artifact ends each access to it. The blob store keeps the bytes, as it does for a deleted version.
- Backups include the records and the bytes.

The MCP tools are `file_upload`, `file_list`, `file_read`, `file_copy`, and `file_delete`. `file_upload` returns an upload plan with a grant, as `artifact_create_upload` does. The grant sends one file to `PUT /api/v1/artifacts/:artifactId/files/:fileId/content`, one time, within one hour. Until then, the planned file counts against the quota and no list shows it. `file_read` has the rules of `artifact_read_file`.

### Comments

`comments.open({element})` opens the comment field of Review. With `element`, the comment points to that element. `comments.propose({body, element})` shows a text to the person. Review stores the comment with the person as author after the person accepts it. The person can change the text first. The declaration is `"comments": {}`.

- The page script converts `element` into the selector, the tag name, and the text that Review uses for its own marks. An element that nothing identifies fails with `invalid_request`.
- The anchor of the thread has `proposedBy: "page"`, and Review shows it. The anchor belongs to the client, as each comment anchor does, so the server does not check this record.
- `propose` returns `{stored: true}`. `open` returns `null` when the field is open.
- A person who cannot comment gets `access_denied`. The public viewer has no comments.

The page cannot read, change, or resolve a comment, and it does not learn the text that the person posted.

### Publication

`publish.save({files, remove})` publishes a new version of the same artifact. It has the rules and the limits of `artifact_publish_text`, with the session of the person.

- The expected version is the version that the page shows. If a newer version exists, the call fails with `conflict` and creates nothing.
- Review shows the paths that the call adds, changes, and removes. The person can read the change before accepting it.
- The person needs the right to publish a version. The version and its action record name the person as publisher and state that a page made the change.
- The page cannot change its declaration, its access setting, or its tags.
- After success, Review opens the new version. The result is `{number, versionId}`.
- `POST /api/v1/artifacts/:artifactId/page-publications` accepts only a browser session with the consent of the person. A page has no other way to publish, and an API key has the ordinary publication tools.
- The version has `publishedByPage: true`, and its action record has `byPage: true`.
- Review shows each changed line. It shows each character that a person cannot see as its code.

The declaration is `"publish": {}`. The public viewer has no publication. The consent of each person stays valid after the publication, as it does after each other new version, because it applies to the declaration.

### Presence and events

`presence.watch(callback)` gives the people who have the page open now, as visitor IDs. With the `profile` capability, it also gives their names. `presence.set(state)` adds a JSON object of up to 1 KiB to the person's own entry.

`events.send(topic, value)` sends a JSON value of up to 4 KiB to the other open pages of the artifact. `events.on(topic, callback)` receives them. The declaration names the topics.

- Presence and events use the request of the live updates. They usually arrive after about one second.
- An entry of presence expires 30 seconds after its last renewal. An event expires after 60 seconds. No read returns an expired row. The next renewal, event, or read of presence in the installation deletes it.
- Review renews the entry every 10 seconds while its browser tab is visible. A person appears after the first call of `presence.watch`, `presence.set`, or `events.on`. A person who closes the page, hides the tab, or loses the access disappears at most 30 seconds later.
- One person has one entry in an artifact, also with several open tabs. The last state applies.
- `PUT /api/v1/artifacts/:artifactId/presence` renews the entry, and `POST .../page-events` sends an event. Both accept only a browser session with the consent of the person. `GET .../data/changes?presence=<position>` also returns the people and the events after a position. An empty position starts at the last event.
- An event contains a random ID of the open page, so that Review can drop the events of the page itself. The page does not get this ID.
- The public viewer has no presence and no events.
- An event can be lost or arrive twice. The page stores a document for something that must stay.
- One person can send 60 events per minute in one artifact.
- Recovery checks exclude these rows. A database backup can contain them, but they are expired when it is restored.

The declaration is `"presence": {"topics": ["cursor"]}`, with at most 20 topics.

With `agent: true`, `agent.send({text})` sends a text of up to 2,000 characters to a connected agent that the person selects. The person sees the complete text and confirms it each time.

- The message arrives in `dispatch_inbox` as an item of the kind `page_message`, with the person, the artifact, the version, and the notice for page content. A bridge over HTTP gets the same text as the `note` of a dispatch with no threads.
- `POST /api/v1/artifacts/:artifactId/page-messages` accepts the message. It needs a browser session and the consent of the person.
- The page gets `{sent: true}` and never the name of an agent, its ID, or an answer. Without a connected agent, the call fails with `unavailable`.
- A message has no threads, so the delivery report moves it to `addressed`.
- Only the sender and the principal of the agent can read or cancel the message. The dispatch list of Review does not show it. The deletion of the artifact deletes it.

### Project files

`projectFiles.list(artifactId)` and `projectFiles.read(artifactId, path)` read the current version of another artifact. The declaration names up to 20 artifacts of the same project.

- The server uses the access of the person who has the page open. A restricted artifact answers like an unknown one.
- The consent request names each of these artifacts that the person can read. It shows only the number of the others.
- A read returns up to 1 MiB, and larger files need several reads. The page sends `offset`, and the result has `nextOffset` and the version ID.
- An ID that the declaration does not name fails with `not_declared`. An unknown artifact, a restricted one, and one of another project fail with `not_found`.
- The server accepts a declaration with an unknown ID, because a refusal would show which artifacts exist. `GET /runtime` and `artifact_get` return `projectFiles` with `{artifacts, otherCount}` for the caller.
- `GET /api/v1/artifacts/:artifactId/project-files/:sourceArtifactId` serves the list, and `GET .../content?path=&offset=` serves one part.
- The page can store what it reads in its own shared documents. The consent request states this.

## Conformance

| ID | Contract | Plan |
| --- | --- | --- |
| `RTM-008` | Give the same query results on each database. | PR 16 |
| `RTM-009` | Apply a batch of writes completely or not at all. | PR 16 |
| `RTM-010` | Apply nested path rules, and let a manager test a lower role. | PR 17 |
| `RTM-011` | Limit the write rate and the size of the installation. | PR 17 |
| `RTM-012` | Show the changes of other people without a reload. | PR 18 |
| `RTM-013` | Add capabilities to the declaration without a change of version 1. | PR 19 |
| `RTM-014` | Give the page the name of the person after consent. | PR 19 |
| `RTM-015` | Save a file after a confirmation, and let the page open the panels of Review. | PR 20 |
| `RTM-016` | Use the device through Review. | PR 21 |
| `RTM-017` | Store uploaded files under a quota. | PR 22 |
| `RTM-018` | Store a comment that the person accepted. | PR 23 |
| `RTM-019` | Publish a new version from the page after a confirmation. | PR 24 |
| `RTM-020` | Show who has the page open, and send temporary events. | PR 25 |
| `RTM-021` | Read files of other artifacts with the access of the person. | PR 26 |
| `RTM-037` | Give an uploaded data file the text type of its name. | After the plan |
| `RTM-038` | Accept what a page asks for only after the person can read all of it. | After the plan |

Each pull request adds its MCP tools, its HTTP routes, and its bridge operations together. It also states the tests that do not run on a live deployment.
