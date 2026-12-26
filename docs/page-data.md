# Page data

An HTML page can keep JSON documents on the server. A poll can store votes, a checklist can store its state, and a form can store drafts. The page needs no server code and no credential.

For a complete page, see the [poll example](../skills/artifact-server/assets/poll/index.html) and its [declaration](../skills/artifact-server/assets/poll/declaration.json). To set limits and to protect the data, see [Operate page data](./page-data-operations.md).

## Add data to a page

1. Add the page script to the HTML before your own script:

   ```html
   <script src="/.artifactserver/runtime.js"></script>
   ```

2. Publish the artifact.
3. Declare the data. Use the MCP tool `artifact_set_runtime`, or `PUT /api/v1/artifacts/:artifactId/runtime`:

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

4. Open the artifact in Review. Review asks each person one time whether the page can use the data.

The script works in Review and in the public viewer. In a raw version link, each request fails with `unavailable`. Publish the page with `reviewMode` `interact` if people must use its controls immediately. See [Review mode](./review-mode.md).

## Read and write documents

The script defines `window.artifactServer.data`:

```js
const {shared, personal, whoami} = window.artifactServer.data;

const {visitorId, manager} = await whoami();
await shared("votes").set(visitorId, {choice: "a"});
const {documents, nextCursor} = await shared("votes").list({limit: 100});
await personal("drafts").merge("current", {text: "Hello"});
```

`shared(collection)` and `personal(collection)` have these methods. Each method returns a promise.

| Method | Result |
| --- | --- |
| `get(id)` | One document: `{id, collection, value, revision, author, createdAt, updatedAt}`. |
| `list({limit, cursor})` | `{documents, nextCursor}`. `nextCursor` is `null` on the last page. A page has 100 documents by default and at most 200. |
| `set(id, value, {expectedRevision})` | `{id, collection, revision, updatedAt}`. It replaces the value. |
| `merge(id, value, {expectedRevision})` | The same result as `set`. `null` deletes a member. |
| `delete(id, {expectedRevision})` | `{existed}`. |

- A value is a JSON object of at most 256 KiB, unless the operator sets another limit.
- `expectedRevision` is optional. Send the revision that the page read to detect a change by another person. Send `0` if the document must not exist.
- `author` and `visitorId` are IDs that apply to one artifact. The page never receives a name, an email address, or an account ID.
- In a collection with `write` `author`, a person can create a document with any free ID. For one vote for each person, use `visitorId` as the ID and count only documents where `id` equals `author`.
- A page receives no change automatically. Call `list` again to read new documents.

## Share data without an account

A person without an account can read a collection with `read` `public`:

1. Declare the collection, for example `"news": {"read": "public", "write": "manager"}`.
2. Give the artifact a public link.
3. Share the artifact link, `/artifacts/:artifactId`. It opens the public viewer at `/view/:artifactId`.

In the viewer, a page can call `list` and `get` for `public` collections. `whoami` returns `{visitorId: null, manager: false}`, also for a signed-in person. Each other operation fails with `access_denied`, so show the controls that write only if `visitorId` is not `null`. Open links to other sites in a new tab with `target="_blank"`.

Everyone who has the link can read each document of a `public` collection. If you remove the public link, the viewer and its data stop.

A reverse proxy that requires a sign-in must allow `/artifacts/*`, `/view/*`, `/api/v1/public/*`, `/assets/*`, `/favicon.svg`, and the content hosts without one.

## Handle a failure

A failed promise has an error with one of these codes in `code`:

| Code | Cause |
| --- | --- |
| `consent_required` | The person did not allow the data. The person can change the answer in **Details**. |
| `unavailable` | The page is not in Review or in the public viewer, the artifact has no declaration, the preview in Review opened another page, or the artifact is not available any more. |
| `not_declared` | The declaration does not name the collection or the personal area. |
| `access_denied` | The access level does not allow the operation. |
| `not_found` | The document does not exist. |
| `conflict` | `expectedRevision` is not the current revision. |
| `quota_exceeded` | The artifact has no space for the write. |
| `too_large` | The document or the request is too large. |
| `invalid_request` | A name, an ID, a value, or an option is not valid. |
| `failed` | Another failure occurred. |

## Limits of a page with data

These limits apply in Review. A page cannot submit a `<form>`, and the `submit` event does not occur. Use a button with `type="button"` and its `click` event. `alert`, `confirm`, `prompt`, and `localStorage` do not work there either.

A page of an artifact with a declaration can load images, fonts, and media only from the files of its own version, `data:`, and `blob:`. It cannot embed a page of another artifact. This stops the page from sending documents to another host. Publish each image and font with the artifact.

Review connects the first page that it opens. If the page navigates to another page, or reloads itself, the new page has no connection. Open the artifact again to connect.

Documents do not belong to a version. A new version reads the documents that earlier versions wrote. See the [artifact runtime specification](../project/spec/artifact-runtime-spec.md) for the access levels and the complete contract.
