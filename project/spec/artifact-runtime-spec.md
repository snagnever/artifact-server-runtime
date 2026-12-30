# Artifact runtime data

**Status:** The runtime declaration (`RTM-001`) is implemented. The document rules (`RTM-002`) and their storage on SQLite, Postgres, and Cloudflare D1 (`RTM-003`) are implemented. The HTTP routes and consent (`RTM-004`) are implemented on the server. The MCP tools (`RTM-005`) are implemented. The connection of a page in Review (`RTM-006`) is implemented. The public viewer (`RTM-007`) is implemented.
**Owner:** Artifact runtime
**Companion documents:** [Runtime capabilities](./artifact-runtime-capabilities-spec.md), [Product specification](./artifact-server-product-spec.md), [Conformance ledger](./conformance.yml), [Decision 0038](./decisions/0038-artifact-runtime-data.md)

## Outcome

An author publishes a page that keeps shared and personal JSON documents. People use the page in Review. A person without an account uses it through a public link. An agent reads and writes the shared documents through MCP. The page receives no credential.

## Terms

| Term | Meaning |
| --- | --- |
| Runtime declaration | The JSON object that enables data for one artifact. |
| Shared collection | A named set of documents. The declaration sets its access levels. |
| Personal area | The documents that one person keeps in one artifact. |
| Visitor ID | A random ID for one principal in one artifact. |
| Manager | The artifact's owner or an administrator. A service principal with `artifact:manage:any` is also a manager. |
| Page | The published HTML that runs in the preview frame. |

## Runtime declaration

```json
{
  "version": 1,
  "data": {
    "personal": true,
    "collections": {
      "votes": { "read": "member", "write": "author" },
      "config": { "read": "public", "write": "manager" }
    }
  }
}
```

- `version` is `1`. [Runtime capabilities](./artifact-runtime-capabilities-spec.md) defines version 2, which adds capabilities and nested collection paths.
- `data.personal` is a Boolean. Omission means `false`.
- `data.collections` has 0 to 50 entries. A collection name matches `^[a-z][a-z0-9_-]{0,63}$`.
- `read` and `write` are both required for each collection.
- The server refuses unknown fields.
- The declaration hash is the SHA-256 of the validated declaration as canonical JSON with sorted keys.

The declaration belongs to the artifact. New versions and restores do not change it. An artifact has no declaration by default.

### Change contract

`PUT /api/v1/artifacts/:artifactId/runtime` accepts `{declaration, expectedCurrentVersionId}` and the standard idempotency-key header. A `null` declaration removes it. MCP `artifact_set_runtime` accepts the same fields plus `artifactId`, `idempotencyKey`, and optional `projectId`. A new artifact can also get its declaration from the tool that publishes it, see [Publish with a declaration](./agent-tools-spec.md#publish-with-a-declaration).

Only a manager can change the declaration. A stale expected current-version ID or a reused key with different input fails without a change. An exact retry returns the original result. A successful change records a `change_runtime` action.

An exact retry returns the original result even if a later change replaced the declaration. The result contains `replayed: true`. The server keeps the retry results of declaration changes apart from the retry results of other operations. Deletion of the artifact deletes them.

A change does not delete documents. If a change removes a collection, only a manager can list, read, and delete its documents. If a change sets `personal` to `false`, each person can still list, read, and delete their own documents. These documents continue to count against the quota.

`GET /api/v1/artifacts/:artifactId/runtime` returns the declaration, its hash, the quota use, and the caller's consent state. MCP `artifact_get` returns the declaration, its hash, and the quota use. The quota use has the totals in `documentBytes` and `documentCount`, and the limits in `maximumDocumentBytes` and `maximumDocumentCount`. The consent state is one of these values:

| Value | Meaning |
| --- | --- |
| `granted` | The person accepted the current declaration. |
| `refused` | The person refused the current declaration. |
| `required` | The person has not answered the current declaration. |
| `not_required` | The caller is not a browser session, or the artifact has no declaration. |

## Access levels

| Level | Read | Write |
| --- | --- | --- |
| `public` | Any person who can open the artifact, including a person without an account on a public link. | Not allowed. |
| `member` | Any principal that can read the artifact with an account. | The same principals create, replace, merge, and delete any document. |
| `author` | Not allowed. | The same principals create documents, and change or delete only their own documents. |
| `manager` | Managers. | Managers. |

These rules apply to every level:

- The artifact visibility gate runs first. A caller without access gets the answer for an unknown artifact.
- A manager can delete any shared document. In an `author` collection, a manager cannot replace or merge another principal's document.
- A service principal or an API key needs `artifact:read` to read and also `artifact-data:write` to write.
- A person without an account never writes.
- An archived project refuses writes.

## Personal area

A personal document belongs to the principal that wrote it. Only that principal can list, read, or change it. The API, the MCP tools, and the bridge refuse every other principal, including managers. The quota use shows only totals for personal documents.

Personal collection names follow the same pattern as shared names. The declaration does not list them. A service principal has no personal area.

## Documents

| Field | Rule |
| --- | --- |
| `collection` | A collection name. |
| `id` | Matches `^[A-Za-z0-9][A-Za-z0-9._:@-]{0,127}$`. |
| `value` | A JSON object with a maximum depth of 32. |
| `revision` | A positive integer from a counter of the artifact. The counter only increases. Each write and each deletion takes one value. |
| `author` | The visitor ID of the principal that created the document. |
| `createdAt`, `updatedAt` | Server times. |

A write either replaces the document or merges into it. A merge follows JSON Merge Patch (RFC 7396). A merge into an absent document creates it.

A write returns the collection, the ID, the new revision, and the update time. It does not return the stored value, because an access level can allow a write without a read.

`expectedRevision` controls concurrent writes:

- A positive value must equal the stored revision.
- `0` means that the document must not exist.
- Without the field, the write applies to the stored state. Only a browser session can omit the field.

If the document or the declaration changes while a write runs, the server applies the rules again to the new state. After 8 attempts, the write fails with `DOCUMENT_CONFLICT`.

Deletion of an absent document succeeds and changes nothing. A retry of a deletion therefore gives the same result.

Lists sort by document ID and use a cursor. The default page has 100 documents and the maximum is 200. A page ends before the sizes of its documents exceed 1 MiB. It always has at least one document if one remains.

Deletion of the artifact deletes its documents, visitor IDs, consent records, and declaration in the same transaction.

## Quota

| Limit | Default | Cloudflare default |
| --- | --- | --- |
| Total size for each artifact | 100 MiB | 10 MiB |
| Documents for each artifact | 25,000 | 25,000 |
| Size of one document | 256 KiB | 256 KiB |
| Total size for the installation | 10 GiB | 250 MiB |
| Writes per minute for one principal in one artifact | 300 | 300 |

The size of a document is the UTF-8 length of its stored JSON. Shared and personal documents use the same quota. The database checks the limits in the transaction that writes the document.

The operator can change the limits with environment variables. Each value is an integer from 1 through the largest value, and the writes per minute are at least 50. A server does not start with another value.

| Limit | Variable | Largest value |
| --- | --- | --- |
| Total size for each artifact | `ARTIFACT_SERVER_DOCUMENT_TOTAL_LIMIT_BYTES` | 1 TiB |
| Documents for each artifact | `ARTIFACT_SERVER_DOCUMENT_COUNT_LIMIT` | 10,000,000 |
| Size of one document | `ARTIFACT_SERVER_DOCUMENT_SIZE_LIMIT_BYTES` | 256 KiB |
| Total size for the installation | `ARTIFACT_SERVER_DOCUMENT_INSTALLATION_LIMIT_BYTES` | 1 PiB |
| Writes per minute | `ARTIFACT_SERVER_DOCUMENT_WRITES_PER_MINUTE` | 1,000,000 |

The Compose package passes these variables to the server. The Helm chart and the cloud deployment programs do not set them yet.

A write that exceeds a limit changes nothing. If the operator lowers a limit below the current use, reads and deletions continue to work.

[Artifact runtime capabilities](./artifact-runtime-capabilities-spec.md#rate-limit-and-installation-quota) has the rules for the writes per minute and for the installation (`RTM-011`).

## Consent

The page can use data for a signed-in person only after that person accepts the declaration. Review shows the request outside the preview frame, at the first data request of the page. The request lists each collection with its access levels, and it lists the personal area.

`PUT /api/v1/artifacts/:artifactId/runtime/consent` accepts `{declarationHash, granted}`. The server stores the last answer of the person with the declaration hash. A hash that is not current fails with `CONSENT_REQUIRED`. Without a declaration, the request fails with `RUNTIME_NOT_DECLARED`. A person can also answer in an archived project, because reads need consent. The route returns `{consent, declarationHash}`. Only a browser session can answer.

Every document route checks consent for a browser session. API keys and MCP credentials need no consent, because no page uses them. An anonymous read needs no consent, because the page learns nothing about the person.

An artifact without a declaration has nothing to accept, so its routes need no consent. The person can still read and delete the personal documents that remain. Review does not connect a page of an artifact without a declaration.

If the person refuses, the page stays open and each data request fails with `consent_required`. The person can change the answer in Review, in the Details panel with **See and change**. In full screen, **Details** in the **More** menu opens this panel. The window of an installed artifact has no panel, so **Open in Review** in **More** leads there.

## HTTP routes

All routes are on the application origin, under `/api/v1/artifacts/:artifactId`. They use the existing authentication, CSRF, and origin checks. The scope is `shared` or `personal`.

| Route | Use |
| --- | --- |
| `POST /data/batch` | Apply several writes in one transaction. |
| `GET /data/changes` | List the collections that changed after a revision, or wait for a change. |
| `GET /data/:scope` | List collections with document counts. |
| `GET /data/:scope/:collection` | List documents. |
| `GET /data/:scope/:collection/:documentId` | Read one document. |
| `PUT /data/:scope/:collection/:documentId` | Replace a document. |
| `PATCH /data/:scope/:collection/:documentId` | Merge into a document. |
| `DELETE /data/:scope/:collection/:documentId` | Delete a document. |

`:collection` can be a nested path in version 2 of the declaration. The routes for documents accept `asRole`. See [runtime capabilities](./artifact-runtime-capabilities-spec.md#path-rules).

`GET /data/:scope` returns `{collections}`, and each entry has `collection` and `documentCount`. The list of documents accepts `limit` and `cursor`, and it returns `{documents, nextCursor}`. `nextCursor` is `null` at the end of the collection.

`PUT` and `PATCH` accept `{value, expectedRevision}`. `DELETE` accepts `{expectedRevision}` or no body, and it returns `{existed}`. `expectedRevision` is optional in a browser session. Every answer has `Cache-Control: private, no-store`.

No data route exists on a version origin.

A person without an account uses these routes on the application origin, under `/api/v1/public/artifacts/:artifactId`. They exist only for an artifact with a public link.

| Route | Use |
| --- | --- |
| `GET /` | Read `{id, name, pageUrl}`. `pageUrl` is the address of the current version. |
| `GET /data/changes` | List the `public` collections that changed after a revision. |
| `GET /data/shared/:collection` | List documents of a `public` collection. |
| `GET /data/shared/:collection/:documentId` | Read one document of a `public` collection. |
| `POST /data/shared/:collection/query` | Query a `public` collection within the limit for reads without an account. |

The routes ignore each credential, so a signed-in person gets the same answers. No other method and no list of collections exists there. An artifact without a public link gives the answer for an unknown artifact. The server reads the public link and the declaration for each request.

### Stored data in Review

Review shows the shared documents to the owner and the administrators in the **Data** tab. The tab is absent when the page keeps none. These routes serve the table:

| Route | Use |
| --- | --- |
| `GET /stored-data` | List the shared collections that have documents. |
| `GET /stored-data/records?collection=` | List documents, at most 200 in one answer. It accepts `cursor`. |
| `PUT /stored-data/records?collection=&documentId=` | Replace a document. |
| `DELETE /stored-data/records?collection=&documentId=` | Delete a document. |

- `GET /stored-data` returns `{collections, visitorId}`. Each collection has `collection`, `documentCount`, `declared`, `write`, and `delete`. `write` and `delete` are `any`, `own`, or `none`.
- The access levels of a manager apply. Each other caller gets `DATA_ACCESS_DENIED`.
- The routes need no consent, because no page uses them. They never select a personal area.
- `PUT` accepts `{value, expectedRevision}`, and `DELETE` accepts `{expectedRevision}`. `expectedRevision` is necessary in both.
- The limits, the rate, and the record of a deletion are those of the data routes.

## Errors

| Server code | HTTP | Page code | Cause |
| --- | --- | --- | --- |
| `INVALID_RUNTIME_DECLARATION` | 400 | — | The declaration is not valid. |
| `INVALID_CAPABILITY_REQUEST` | 400 | `invalid_request` | A value for a page capability is not valid. |
| `INVALID_DOCUMENT` | 400 | `invalid_request` | The name, ID, value, or depth is not valid. |
| `CONSENT_REQUIRED` | 403 | `consent_required` | The person has not accepted the current declaration. |
| `DATA_ACCESS_DENIED` | 403 | `access_denied` | The access level refuses the operation. |
| `RUNTIME_NOT_DECLARED` | 404 | `not_declared` | The artifact has no declaration, or the collection or personal area is not declared. |
| `DOCUMENT_NOT_FOUND` | 404 | `not_found` | The document does not exist. |
| `DOCUMENT_CONFLICT` | 409 | `conflict` | `expectedRevision` does not match. |
| `DATA_QUOTA_EXCEEDED` | 409 | `quota_exceeded` | The write exceeds the quota of the artifact or of the installation. |
| `DATA_RATE_LIMITED` | 429 | `rate_limited` | The principal made too many writes in the current minute. |
| `DOCUMENT_TOO_LARGE` | 413 | `too_large` | The document or the batch exceeds the size limit. |
| `TEXT_NOT_FOUND` | 409 | — | The text to replace does not occur in the field. |
| `TEXT_NOT_UNIQUE` | 409 | — | The text to replace occurs more than once in the field. |
| `FILE_NOT_FOUND` | 404 | `not_found` | The uploaded file does not exist. |
| `FILE_TOO_LARGE` | 413 | `too_large` | The uploaded file exceeds the size limit. |
| `FILE_REFUSED` | 422 | `file_refused` | The SVG file can run code or load another resource. |

Other failures reach the page as `failed`, without the server message. The page code `unavailable` means that no bridge exists, or that the artifact is not available any more.

## MCP tools

| Tool | Use |
| --- | --- |
| `artifact_set_runtime` | Set or remove the declaration. |
| `data_list` | List collections or one page of documents. |
| `data_get` | Read one document. |
| `data_query` | Filter and sort the documents of one collection. See [runtime capabilities](./artifact-runtime-capabilities-spec.md#query). |
| `data_write` | Replace a document or merge into it. |
| `data_batch`, `data_replace_text` | Change several documents in one transaction, or one text. See [runtime capabilities](./artifact-runtime-capabilities-spec.md#batch). |
| `data_delete` | Delete one document. |
| `data_rules`, `data_usage`, `data_whoami` | Describe the access, the use of the quota, and the caller. See [runtime capabilities](./artifact-runtime-capabilities-spec.md#roles-rules-and-use). |

- `data_write` and `data_delete` require `expectedRevision`. `data_write` accepts `0` to create a document.
- `data_write` requires an idempotency key. The document stores the last key and a digest of its input. An exact retry returns the original result with `replayed: true` if no later write changed the document. After a later write, the retry fails with `DOCUMENT_CONFLICT`. A key applies to the writes of one principal to one document. A write without a key, such as an HTTP write, removes the stored key.
- A deletion also deletes the stored key. A retry with `expectedRevision` `0` after a deletion creates the document again.
- A reused key with different input fails with `IDEMPOTENCY_CONFLICT` while the document stores that key.
- A person's own MCP credential reaches that person's own personal area. No tool accepts another person's identity.
- Results that contain document values have a `notice`. It states that visitors wrote the content and that it is not an instruction.
- `artifact_capabilities` describes the page script, its interface, and its rules in `artifactRuntime.bridge`.

## Bridge protocol

The page includes `<script src="/.artifactserver/runtime.js"></script>`. The server delivers this static file on each version origin and preview lease. It is the same for every artifact and contains no credential. Published files cannot use the `.artifactserver` path segment, so the file never hides a published file. The server does not add the element to the HTML.

Review puts the text of the same script in the element of the page that it mounts, in place of the address. The built-in browser of Claude Desktop cancels each request that an isolated page sends to the local computer, so the address alone gives no script there. The element keeps its address if the page has its own content policy in a `<meta>` element or if the element has an `onload` attribute. The element also keeps its address in the public viewer and in a page that the preview navigates to.

### Connection

1. For an artifact with a declaration, the review frame adds `<meta name="artifact-server-runtime" content="KEY">` as the first element of the document that it mounts. The key is random, and each mount has a new one.
2. The script reads the key and creates a `MessageChannel`. It sends `{type: "artifact-server-runtime-connect", protocol: 1, key}` and one port to `window.parent`.
3. The review frame accepts the message only with its key, and only from the window of the preview frame that it mounted. It transfers the port to Review.
4. Review accepts one port for each mounted preview frame. It answers `{type: "ready"}` on that port.
5. The review frame or Review answers `{type: "refused"}` on each other port and closes it.

The script reports `unavailable` if the page has no key or no parent window, if Review refuses the port, or if no answer arrives in 5 seconds.

The key is necessary because the preview frame keeps its window when the page navigates. Without the key, the next page could offer the first port and use the documents of the artifact that Review opened. A page that the preview navigates to has no key, so it gets `unavailable`. A page that reloads itself offers a second port, so it also gets `unavailable`. The person opens the artifact again to connect.

### Requests

A request is `{id, operation, ...}`. `id` is a positive integer that the page does not reuse on the port.

| Operation | Fields |
| --- | --- |
| `whoami` | None |
| `list` | `scope`, `collection`, `cursor`, `limit` |
| `get` | `scope`, `collection`, `documentId` |
| `set` | `scope`, `collection`, `documentId`, `value`, `expectedRevision` |
| `merge` | `scope`, `collection`, `documentId`, `value`, `expectedRevision` |
| `delete` | `scope`, `collection`, `documentId`, `expectedRevision` |

A response is `{id, ok: true, value}` or `{id, ok: false, error: {code}}`. `whoami` returns the visitor ID and whether the person is a manager. It returns `{visitorId, manager}`, and no account ID, name, or email address. `whoami` needs consent, like each other operation. `GET /api/v1/artifacts/:artifactId/runtime` returns the same two values to the caller in `viewer`. `visitorId` is `null` there until the person answers a declaration, and it is always `null` for an API key.

Review validates each message. It refuses an unknown operation, an unknown field, a message larger than 300 KiB, and more than 32 open requests. The message never contains an artifact ID. Review uses the artifact that it opened.

Review measures the message as UTF-8 JSON. It answers `too_large` for a message above the limit and `invalid_request` for each other refusal. It ignores a message without a valid `id`. The script keeps later requests in the page while 32 requests are open.

The server checks consent for each request. When it answers `CONSENT_REQUIRED`, Review reads the declaration again and asks the person, if the person did not refuse that declaration. All open requests wait for the same answer.

### Script interface

The script defines `window.artifactServer.data`:

```js
const {shared, personal, whoami} = window.artifactServer.data;

await shared("votes").set("option-a", {choice: "a"});
const page = await shared("votes").list({limit: 100});
await personal("drafts").merge("current", {text: "..."});
```

Each method returns a promise. A failed promise has an `Error` with the page code in `code`.

### Content policy

For an artifact with a declaration, the network source of the page is its own preview lease. This applies to scripts, styles, images, fonts, media, connections, and frames. Scripts, styles, and fonts can also come from a fixed list of public hosts. Images, fonts, and media can also use `data:` and `blob:`. Review opens `/review-frame?dataLease=TOKEN`, and the server puts the host of that lease in the policy of the frame. The review frame can also load its own scripts, styles, and icon from the application.

The list is in `src/core/page-resource-hosts.ts`. It is the same for each page and each installation. It has the hosts and the types of resource that Claude permits in its artifacts: Google Fonts, cdnjs, jsDelivr, unpkg, and the script hosts of Tailwind, jQuery, and Plotly. Connections, images, media, and frames never use it.

The list is an exception to the isolation of a page with documents. A script of the page can put a document in the address of a file on a listed host, and the operator of that host receives it. An author could read some of it, because anyone can publish a package on npm and jsDelivr shows public statistics for each file of a package. The person therefore trusts the author of the page when they accept the declaration. The policy still blocks a request to a host of the author, and a stylesheet or a library cannot load an image from another host.

The policy does not stop an address that Review opens for the page. A click on a link to another site opens a new tab only after the person confirms the complete address, because the address can contain documents.

Each file of the lease gets the same policy, because a nested frame does not inherit the policy of the page that contains it. The server reads the declaration for each request, so the policy also applies to a lease that was open before the declaration.

A policy with every content host is not sufficient. The page could then open a page of another artifact in a frame, send documents to it, and that page has no such policy. An artifact with a declaration therefore cannot show another artifact in a frame.

An artifact without a declaration can use the same list for scripts and styles. Its fonts, images, and media can come from each host. The policy does not stop a page that uses WebRTC or DNS prefetch.

### Fonts of the server

Each version origin and preview lease delivers a stylesheet at `/.artifactserver/fonts/fonts.css` and the font files that it names. They are the same for every artifact, need no session, and contain no artifact data. A page thus has fonts without a request to a public host.

- The families are those that the page guides recommend. Their names are the same as in Google Fonts.
- The build takes the files from the Fontsource packages. It keeps the Latin and the extended Latin letters.
- `licenses.txt` in the same directory has the license of each family.
- The path accepts only a file name of this directory. No other file of the application is available there.

### Base style sheet of the pages

Each version origin and preview lease delivers the base style sheet of the page guides at `/.artifactserver/kit/1.css`. A page names it in a `link` element, so an agent does not write these rules again in each page.

- The style sheet is the same for every artifact, needs no session, and loads no other file.
- The content of a published file does not change, because pages depend on it. A change of the kit is a new file, such as `2.css`, and the server keeps the old one.
- The review frame puts the text of the style sheet in the page, as it does with the runtime script. The built-in browser of Claude Desktop cancels requests of a page to a local server. A page with its own content policy, and a `link` element with `media`, `disabled`, or `onload`, keep the address.
- The application origin delivers the same file at `/page-kit/1.css`. An agent downloads it for a test on its own computer.
- A copy of a page outside the server does not have the style sheet.

## Public viewer

`/view/:artifactId` on the application origin shows the current version of an artifact with a public link. It needs no account. For a person without a session, the links `/artifacts/:artifactId` and `/review/:artifactId` open the viewer if a person without an account can use a part of the declaration, or if a part needs a sign-in. Otherwise the two links open the version address, which has no bridge. An artifact without a public link gets the answer for an unknown artifact.

`/artifacts/:artifactId` is the one address of an artifact (`AUTH-045`). A signed-in person who can see the artifact goes to the current version in Review, also when the artifact has a public link. A browser that can show neither Review nor a public page goes to Review for the sign-in. The redirect is the same for a private artifact and for an unknown one. A program that does not accept `text/html` gets `CONTENT_NOT_PUBLIC` or `ARTIFACT_NOT_FOUND`. The parameters `mode` and `path` select the Review mode and the file. The server ignores an invalid value.

- The viewer shows the version address in a sandboxed frame. The page keeps the origin of its version. It cannot navigate the viewer.
- The page script offers a port without a key, because the review frame did not mount the page. The viewer accepts a port only from its own frame and from the origin of the version. Each other port is refused.
- A page that opens another page of the same version connects again. The new port replaces the earlier one.
- `list`, `query`, and `get` work for `public` collections. `whoami` returns `{visitorId: null, manager: false}`. Each other operation, and each other declared collection, fails with `access_denied`.
- In the workspace service, each public link opens in the viewer, also without a declaration, because the viewer has the link **Report this page** below the page (`WSP-009`). `?path=` opens one file of the version.
- The viewer sends no cookie. A signed-in person is anonymous there, so the viewer needs no consent.
- A part needs a sign-in if the viewer refuses it: a personal area, a collection that members or authors can write, a collection without `read` `public`, or a capability that works only in Review. The viewer then shows a link to the current version in Review.
- On a local-owner server, Review gives each person on the computer of the server the session of the owner, without a sign-in. The text next to the link says so. `opensAsOwner` in the answer of `GET /api/v1/public/artifacts/:artifactId` is `true` only if the server is in local-owner mode, the request names a loopback host, and the request has no forwarded header.
- `/review/:artifactId` opens Review, not the viewer, if the browser has a valid session, a part needs a sign-in, and no collection is `public`. The viewer would have no document for the page. `/view/:artifactId` always opens the viewer.
- The viewer keeps no copy after the artifact stops being public. An open page then gets `unavailable` for each request.

The frame has no content policy of its own, because each document that the page can read there is public. The policy of the viewer limits its frame to the version address, so a link to another site must open a new tab.

A site that embeds the version address can answer the page script in place of the viewer. It then controls only what the page shows on that site. A site that copies the public page can do the same.

## Storage

SQLite, Postgres, and Cloudflare D1 each add four tables:

| Table | Contents |
| --- | --- |
| `artifact_runtime` | Declaration, hash, revision counter, quota counters, and limits. |
| `artifact_runtime_changes` | Idempotency key, input digest, version ID, and result of each declaration change. |
| `artifact_visitors` | Visitor ID and consent for each principal and artifact. |
| `artifact_documents` | Scope, owner, collection, ID, JSON, size, revision, author, last writer, times, and last write key. |

Existing artifacts need no data migration. Backups, restores, and the Cloudflare recovery check include the four tables. `RTM-001` adds `artifact_runtime`, without its counters and limits, and `artifact_runtime_changes`. `RTM-002` adds the counters, the limits, and the other two tables on SQLite, and `RTM-003` adds them on Postgres and D1.

SQLite and D1 count documents with triggers. Postgres locks the `artifact_runtime` row for each change, so writes to one artifact run one after another. D1 runs each change as one atomic batch, and each statement of the batch checks that the state is still the one that the server read. Every database sorts document IDs by their bytes.

The Cloudflare recovery check reads the documents in pages. `RTM-004` adds the consent columns to `artifact_visitors`. A visitor from an earlier database keeps its visitor ID and has no answer. `RTM-005` adds the last write key and its input digest to `artifact_documents`. A document from an earlier database has no key. `RTM-009` adds `artifact_document_batches`, and `RTM-011` adds `artifact_document_write_counts`. `RTM-012` adds `artifact_collection_revisions` with the last revision of each collection, and it reads the first values from the stored documents. These tables contain no document value.

## Conformance

| ID | Contract |
| --- | --- |
| `RTM-001` | Store, validate, and change the declaration under the management rules. |
| `RTM-002` | Apply access levels, personal scope, revisions, and quotas to documents. |
| `RTM-003` | Give the same results on SQLite, Postgres, and D1, and keep the quota with several replicas. |
| `RTM-004` | Serve documents over HTTP, and refuse a browser session without current consent. |
| `RTM-005` | Give agents idempotent document tools without access to another person's personal area. |
| `RTM-006` | Connect a page in Review to its documents without a credential. |
| `RTM-007` | Let a person without an account read `public` collections of a public artifact. |
| `RTM-027` | Let a page load scripts, styles, and fonts from a fixed list of public hosts. |
| `RTM-034` | Deliver a set of fonts on each content host. |
| `RTM-036` | Let a manager see, download, change, and delete the shared documents in Review. |
| `RTM-041` | Deliver the base style sheet of the page guides on each content host. |

`RTM-001`, `RTM-002`, `RTM-004`, and `RTM-005` have passing behavior and failure tests on a local installation. `RTM-006`, `RTM-007`, `RTM-027`, `RTM-034`, and `RTM-041` have passing browser tests in Chromium on a local installation. `RTM-003` has passing tests on SQLite, a Postgres server, and the local D1 of the Workers runtime. `RTM-002`, `RTM-003`, `RTM-004`, `RTM-005`, `RTM-006`, `RTM-007`, `RTM-027`, `RTM-034`, and `RTM-041` have the status `implementing`, because live deployments have no evidence.
