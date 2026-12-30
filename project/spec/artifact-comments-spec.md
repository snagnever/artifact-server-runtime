# Artifact comments

**Status:** Accepted; implemented — CMT-001 through CMT-015 are behavior-verified on the local deployment. CMT-014 (review-viewer containment) has focused hostile-artifact proof in `tests/browser/review-sandbox.spec.ts`; CMT-015 (artifact-first viewer shell) is proved in `tests/browser/frontend-mvp.spec.ts`. Both use the durable Playwright report at `project/evidence/browser.json`; broader deployment release gates remain separate (August 26, 2026)
**Date:** August 17, 2026
**Owner:** Artifact Server product engineering
**Companion documents:** [Product specification](./artifact-server-product-spec.md), [Plannotator and Artifact Server integration](./plannotator-artifact-server-integration-spec.md), [Conformance ledger](./conformance.yml)

## 1. What this changes and why

Artifact Server gains first-class comment threads on artifact versions: create, reply, resolve, reopen, edit, delete, list, and poll, through the HTTP API, MCP, and the web application.

This reverses a written product decision. Today the product specification lists comments, annotations, and review workflow under "what stays outside it" (`artifact-server-product-spec.md:25`, `:231`, `:241`, `:490`) and the conformance ledger records the exclusion as `SCP-003` and the ownership split as `PLN-003`. The reason to change it: a comment on a published artifact belongs next to the immutable version it was made on, and Artifact Server's users and agents need to leave and answer feedback without a second product.

Workspaces is not part of this work. The only tie is deliberate: the data model and vocabulary below copy the Workspaces comment model (`annotations` / `annotation_replies`) so the two products describe a comment the same way. No Workspaces integration, client, or migration is designed, assumed, or required here.

The changes that go with this spec when it is approved:

| Where | Change |
| --- | --- |
| `project/spec/decisions/0019-artifact-comments.md` | New ADR: Artifact Server stores comment threads on its own artifact versions, using the Workspaces comment vocabulary. |
| `project/spec/artifact-server-product-spec.md` | Row 25 drops "comments, annotations, review workflow"; the Plannotator section (`:231`, `:241`) no longer claims Artifact Server stores no comment record; `:490` out-of-scope list drops comments and replies. |
| `project/spec/conformance.yml` | `SCP-003` narrows to "notifications, workspace collaboration, workspace membership"; `PLN-003` drops the claim that Artifact Server stores no comment or reply; new `CMT-001…CMT-012` (section 11); `PLN-009/010` (review bridge) unchanged and remain the reference for in-page anchoring. |
| `project/spec/artifact-server-mcp-baseline.md` | Seven new tools (section 8). |

What does not change: Artifact Server adds no organization, no workspace, and no live push. The [mentions and replies](#mentions) of decisions 0068 and 0073 are the only record that tells a person about a comment. Nothing in Workspaces changes.

## 2. Vocabulary (deliberately borrowed from Workspaces)

| Term | Meaning here | Workspaces equivalent |
| --- | --- | --- |
| Comment thread | One root comment on one exact artifact version, optionally on one file inside it, with a client-owned anchor. Has a state. | `annotations` row |
| Reply | One follow-up on a thread. One level; no reply to a reply. No state, no anchor. | `annotation_replies` row |
| State | `open` or `resolved`. Reopen is the same operation as resolve with the other value. | `state` |
| Anchor | Opaque JSON the client owns; the server validates only size and, when present, that a top-level `point` has `x` and `y` in 0..1. | `anchor_json` |
| Author | The principal that made the write, denormalized as `principalId`, `principalKind`, `displayName`, `authorizedByPrincipalId`. | `author`, `author_name`, `agent_id`, `agent_name`, `author_via` |

The MCP argument names below mirror the Workspaces `workspaces.*_annotation` tools where a field means the same thing (`body`, `anchor`, `state`, `resolved`), and Artifact Server names where the concept is Artifact Server's (`artifactId`, `versionId`, `projectId`, `idempotencyKey`).

## 3. Model

Two records. Both are project-scoped and installation-scoped like everything else in `src/core/model.ts`.

```ts
/** One root comment on one exact saved version. */
export interface CommentThreadRecord {
  readonly id: string;                       // "cmt_" + UUID
  readonly installationId: string;
  readonly projectId: string;
  readonly artifactId: string;
  readonly versionId: string;                // always an exact version, never "current"
  readonly path: string | null;              // manifest entry path inside the version; null = the whole version
  readonly anchor: unknown | null;           // opaque JSON, ≤ 16 KiB serialized
  readonly body: string;                     // 1..8 192 characters after trim
  readonly state: "open" | "resolved";
  readonly author: CommentAuthor;
  readonly resolvedAt: string | null;
  readonly resolvedBy: CommentAuthor | null;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly replyCount: number;               // derived on read
}

/** One follow-up inside a thread. */
export interface CommentReplyRecord {
  readonly id: string;                       // "rpl_" + UUID
  readonly threadId: string;
  readonly projectId: string;
  readonly body: string;                     // 1..8 192 characters
  readonly author: CommentAuthor;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface CommentAuthor {
  readonly principalId: string;              // member_…, service:key_…, local-api-token
  readonly principalKind: "human" | "service";
  readonly displayName: string;              // captured at write time, never re-read
  readonly authorizedByPrincipalId: string | null;
}
```

Invariants the repository enforces in one transaction:

1. `versionId` must be a saved version of `artifactId` in `projectId`; the artifact must not be tombstoned. Deleting an artifact (tombstone) hides its threads from listing; it does not delete them (same retention posture as versions).
2. `path`, when present, must be an entry path in that version's manifest (`manifest_entries (version_id, path)`). Because versions are immutable this check is exact and permanent; a comment can never point at a file that later disappears.
3. A reply can be added only while the thread is `open`; the check and the insert happen in the same transaction so a concurrent resolve cannot slip a reply into a resolved thread.
4. Deleting a thread deletes its replies in the same transaction.
5. `installationId` and `projectId` come from the trusted request context, never from the body.

Anchor rule, copied from Workspaces `refineAnchorPointContract` so the two clients can share renderers: the server never interprets the anchor except that if a top-level `point` object exists it must have numeric `x` and `y` in `[0, 1]`. Everything else (`kind: "page"`, `htmlAnchor`, `startMeta`/`endMeta`, future `pdfPage`, `timestamp`) is client vocabulary. Early clients emit `{kind:"page"}` (whole file); the in-page anchoring slice adds the Workspaces `htmlAnchor` / `startMeta` shapes.

Author display name: `Principal` in `src/core/identity.ts` has no name today, and member listing is administrator-only, so a reader cannot resolve `member_…` ids. `Principal` gains `displayName: string`, populated where principals are built: `humanPrincipal(member)` uses `member.displayName`; managed API keys use the key's `name` (or the bound member's name for member-bound keys); the deployment token uses `"Deployment token"`; the local principal uses `"Local"`; the MCP adapter and CLI profile schemas add the field as optional and default it. The comment row copies the value at write time (Workspaces `author_name` semantics), so renames do not rewrite history.

## 4. Storage

One new port in `src/core/ports.ts`:

```ts
export interface CommentRepository {
  createThread(command: CreateCommentThread): Promise<CommentThreadRecord>;
  findThread(projectId: string, artifactId: string, threadId: string): Promise<CommentThreadRecord | null>;
  listThreads(command: ListCommentThreads): Promise<CommentThreadPage>;   // keyset on (createdAt, id); filters: versionId?, state? (since? filters updatedAt, inclusive)
  updateThread(command: UpdateCommentThread): Promise<CommentThreadRecord>;   // body and/or anchor and/or state
  deleteThread(command: DeleteCommentThread): Promise<CommentThreadDeletion>;
  createReply(command: CreateCommentReply): Promise<CommentReplyRecord>;
  listReplies(threadId: string): Promise<readonly CommentReplyRecord[]>;    // threads are small; no paging on replies
  updateReply(command: UpdateCommentReply): Promise<CommentReplyRecord>;
  deleteReply(command: DeleteCommentReply): Promise<void>;
  findIdempotentThread(projectId: string, idempotencyKey: string): Promise<CommentThreadRecord | null>;
  findIdempotentReply(projectId: string, idempotencyKey: string): Promise<CommentReplyRecord | null>;
}
```

`IdGenerator` gains `commentThreadId()` and `commentReplyId()`.

Three implementations, one per existing SQL backend, each behind the same conformance tests:

| Backend | File | Migration |
| --- | --- | --- |
| SQLite (local, compact Compose) | `src/storage/sqlite-artifact-repository.ts` (or a sibling `sqlite-comment-repository.ts` sharing the `DatabaseSync`) | `requiredSqliteSchemaVersion` 4 → 5 |
| Postgres (single server, Kubernetes, AWS, GCP) | `src/storage/postgres-comment-repository.ts` | `requiredPostgresSchemaVersion` 3 → 4 |
| D1 (Cloudflare) | `deploy/cloudflare/src/d1-comment-repository.ts` | next entry in `d1-migrations.ts` |

Tables (SQLite dialect; Postgres and D1 are the same shape):

```sql
CREATE TABLE comment_threads (
  id TEXT PRIMARY KEY,
  installation_id TEXT NOT NULL,
  project_id TEXT NOT NULL REFERENCES projects(id),
  artifact_id TEXT NOT NULL REFERENCES artifacts(id),
  version_id TEXT NOT NULL REFERENCES versions(id),
  path TEXT,
  anchor_json TEXT,
  body TEXT NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('open', 'resolved')),
  author_principal_id TEXT NOT NULL,
  author_principal_kind TEXT NOT NULL CHECK (author_principal_kind IN ('human', 'service')),
  author_display_name TEXT NOT NULL,
  author_authorized_by_principal_id TEXT,
  resolved_at TEXT,
  resolved_by_principal_id TEXT,
  resolved_by_display_name TEXT,
  idempotency_key TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (project_id, idempotency_key)
) STRICT;

CREATE TABLE comment_replies (
  id TEXT PRIMARY KEY,
  thread_id TEXT NOT NULL REFERENCES comment_threads(id) ON DELETE CASCADE,
  project_id TEXT NOT NULL REFERENCES projects(id),
  body TEXT NOT NULL,
  author_principal_id TEXT NOT NULL,
  author_principal_kind TEXT NOT NULL CHECK (author_principal_kind IN ('human', 'service')),
  author_display_name TEXT NOT NULL,
  author_authorized_by_principal_id TEXT,
  idempotency_key TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (project_id, idempotency_key)
) STRICT;

CREATE INDEX comment_threads_artifact_created ON comment_threads (artifact_id, created_at DESC, id DESC);
CREATE INDEX comment_threads_version_created  ON comment_threads (version_id, created_at DESC, id DESC);
CREATE INDEX comment_threads_updated          ON comment_threads (artifact_id, updated_at);
CREATE INDEX comment_replies_thread_created   ON comment_replies (thread_id, created_at, id);
```

Idempotency: creates carry a required `Idempotency-Key` (16..200 characters, the existing `parseIdempotencyKey`). The key is stored on the row; a replay with the same key in the same project returns the original row with `replayed: true`. This is the same duplicate-post guard Artifact Server already applies to publishes and management mutations. Updates, resolves, and deletes are idempotent by nature and take no key.

Audit: every comment mutation appends to the existing `actions` ledger (`AUD-001`) with new `ArtifactActionKind` values `comment_create`, `comment_reply`, `comment_update`, `comment_resolve`, `comment_reopen`, `comment_delete`. The ledger already has `artifact_id`, `version_id`, `principal_id`, `authorized_by_principal_id`, and `idempotency_key`, so no schema change there; `idempotency_key` for non-create comment actions is `comment:<threadId>:<updatedAt>`. The actions route stays as it is (management-gated, no new filter); the web `ActionHistory` gains labels for the six new kinds.

Backups: the two tables live in the same database as artifacts; every existing backup and restore path covers them with no new step. Nothing is stored in blob storage.

## 5. Access

Reuses `AuthorizationService` (`src/application/authorization.ts`) with three additions. No per-artifact ACL, no per-project member list (`SCP-008` still holds).

| Operation | Rule | New code |
| --- | --- | --- |
| List and read threads and replies | Same as reading artifact history: `requireArtifactRead` (direct human member, or key with `artifact:read` / `artifact:manage:any`). Public-link viewers never see comments; comments are never served from the content origin. | none |
| Create thread, reply, resolve, reopen | Any direct human member, or a service principal with the new capability `comment:write`. | `principalCapabilities.writeComments = "comment:write"`, `requireCommentWrite` |
| Edit body or anchor (thread or reply) | Only the author: `principal.id === author.principalId`. Administrators cannot edit other people's comments. | `requireCommentAuthor(principal, author)` |
| Delete (thread or reply) | The author, or a human administrator, or a service principal with `artifact:manage:any`. | `requireCommentAuthorOrAdministration(principal, author)` |
| Every operation | Installation must match; project must resolve; archived projects reject writes (`ProjectArchived`) and allow reads. Cross-project ids fail as not-found without disclosure. | existing |

Owner's rule (August 17, 2026): you can edit only what you wrote; an administrator can delete anyone's comment but cannot rewrite it. Nobody except the author can change the words attributed to that author. This is stricter than Workspaces (edit-gated, no author gate) on purpose: Artifact Server has per-person accounts, an audit ledger, and agents posting under service principals, so an agent or coworker must not be able to alter a person's note. Deleting a thread by an administrator also deletes its replies (section 3, invariant 4) and records `comment_delete` with the administrator as principal.

Author identity for a service principal is the key's `principalId` (`service:key_…`). Rotation replaces the credential without changing that principal, so comments and action records remain attributed to the same author.

## 6. Application service

`src/application/artifact-comments.ts`, `ArtifactCommentService`, built with `Context.Service` and `Layer.effect` like `ArtifactManagementService`; depends on `AuthorizationService`, `ProjectManagementService`, an `ArtifactCommentRepository` (Effect-wrapped view of the port, same wrapping pattern as `ArtifactManagementRepository`), and `ApplicationClock`. Operations:

```
createThread({principal, projectId, artifactId, versionId, path, anchor, body, idempotencyKey})
listThreads({principal, projectId, artifactId, versionId?, state?, since?, cursor, limit})   // limit 1..100
getThread({principal, projectId, artifactId, threadId})                                     // thread + replies
updateThread({principal, projectId, artifactId, threadId, body?, anchor?, state?})
deleteThread({principal, projectId, artifactId, threadId})
createReply({principal, projectId, artifactId, threadId, body, idempotencyKey})
updateReply({principal, projectId, artifactId, threadId, replyId, body})
deleteReply({principal, projectId, artifactId, threadId, replyId})
```

Order inside every operation: resolve project → authorize → load artifact (not tombstoned) → load version (exact) → validate input → repository transaction → action record. Same order as `ArtifactManagementService.getArtifact`, so failure precedence (project not found before artifact not found before authorization) matches the rest of the API.

New errors in `src/core/errors.ts`:

| Code | HTTP | When |
| --- | --- | --- |
| `COMMENT_NOT_FOUND` | 404 | Thread or reply does not exist in the resolved project and artifact. |
| `COMMENT_RESOLVED` | 409 | Reply attempted on a resolved thread. Mirrors Workspaces `annotation_resolved`. |
| `INVALID_COMMENT` | 422 | Body empty or > 8 192 characters; anchor > 16 KiB or fails the point rule; `path` not in the version manifest. |
| `IDEMPOTENCY_CONFLICT` | 409 | Existing code; same key with different input. |

Limits live in `src/core/publishing-limits.ts` next to the existing ones: `maximumCommentBodyCharacters = 8_192`, `maximumCommentAnchorBytes = 16_384`, `maximumCommentPageSize = 100`.

## 7. HTTP API

All under `/api/v1`, all `account_required` in effect (bearer or session), all accept `?projectId=` like the artifact routes, JSON bodies through `boundedJsonBody`.

| Method and path | Body / query | Returns |
| --- | --- | --- |
| `GET /artifacts/:artifactId/comments` | `?versionId=` `?state=open\|resolved` `?since=<ISO>` `?cursor=` `?limit=` | `{items: Thread[], nextCursor}`; each `Thread` includes `replyCount` and `links.version` (the exact-version browser link) |
| `POST /artifacts/:artifactId/versions/:versionId/comments` | header `Idempotency-Key`; `{path?, anchor?, body}` | `201 {thread, replayed}` |
| `GET /artifacts/:artifactId/comments/:threadId` | | `{thread, replies: Reply[]}` |
| `PATCH /artifacts/:artifactId/comments/:threadId` | `{body?, anchor?, state?}` (at least one) | `{thread}` |
| `DELETE /artifacts/:artifactId/comments/:threadId` | | `204` |
| `POST /artifacts/:artifactId/comments/:threadId/replies` | header `Idempotency-Key`; `{body}` | `201 {reply, replayed}` |
| `PATCH /artifacts/:artifactId/comments/:threadId/replies/:replyId` | `{body}` | `{reply}` |
| `DELETE /artifacts/:artifactId/comments/:threadId/replies/:replyId` | | `204` |

Wire shape for a thread (camelCase, same conventions as `versionResponse`):

```json
{
  "id": "cmt_…", "artifactId": "art_…", "versionId": "ver_…", "projectId": "prj_…",
  "path": "index.html", "anchor": {"kind": "element", "htmlAnchor": {"selector": "…", "text": "…", "point": {"x": 0.42, "y": 0.13}}},
  "body": "This chart's axis label is wrong.",
  "state": "open",
  "author": {"principalId": "member_…", "principalKind": "human", "displayName": "Michael Ramos", "authorizedByPrincipalId": null},
  "resolvedAt": null, "resolvedBy": null,
  "replyCount": 2,
  "createdAt": "2026-08-17T18:04:11.000Z", "updatedAt": "2026-08-17T18:09:40.000Z",
  "links": {"self": "/api/v1/artifacts/art_…/comments/cmt_…", "version": "/api/v1/artifacts/art_…/versions/ver_…"}
}
```

`?since=` filters on `updatedAt` so a poller sees resolves and edits, not only new threads. Replies bump the parent thread's `updatedAt` for the same reason. The service normalizes `since` to the stored millisecond ISO form, so a second-precision instant names the second it opens rather than the instant after it. Delivery is at least once, not exactly once: the filter is inclusive (`updatedAt >= since`), and the keyset runs on `(createdAt, id)`, so an edit made to an already-paged thread during a pass belongs to the next pass. A poller therefore advances `since` to the time its pass **started**, not to the newest `updatedAt` it saw, and tolerates repeats.

### Version file read for the review viewer

One additional authenticated app-origin route supports the in-page review viewer (section 9a):

| Method and path | Query | Returns |
| --- | --- | --- |
| `GET /artifacts/:artifactId/versions/:versionId/file` | `?projectId=` `?path=<manifest path>` | The stored bytes of that manifest entry. |

Authorization is `requireArtifactRead` (same as reading history). The response is deliberately non-renderable on the app origin: `Content-Type: application/octet-stream`, `X-Content-Type-Options: nosniff`, `Content-Disposition: attachment`. Because the route names one immutable version, it serves a strong `ETag` (the entry's SHA-256), answers `If-None-Match` with `304`, supports single byte ranges, and uses `Cache-Control: private, max-age=31536000, immutable` so only the signed-in browser caches the bytes. Navigating to it downloads; only `fetch()` from the signed-in app can use it. It never serves on the content domain and changes nothing about content sessions (`AUTH-015`, `PLN-008` untouched).

## 8. MCP tools

Follow the existing `noun_verb` naming in `src/mcp/artifact-mcp-server.ts` (`artifact_list`, `artifact_set_tags`, …). Seven tools; annotations use the existing `readOnlyAnnotations` and `idempotentWriteAnnotations` objects.

| Tool | Input | Output |
| --- | --- | --- |
| `comment_list` | `{artifactId, projectId?, versionId?, state?, since?, cursor?, limit?}` | `{items, nextCursor}` (threads without replies) |
| `comment_get` | `{artifactId, threadId, projectId?}` | `{thread, replies}` |
| `comment_create` | `{artifactId, versionId, projectId?, path?, anchor?, body, idempotencyKey}` | `{thread, replayed}` |
| `comment_reply` | `{artifactId, threadId, projectId?, body, idempotencyKey}` | `{reply, replayed}` |
| `comment_resolve` | `{artifactId, threadId, projectId?, resolved: boolean}` (`false` reopens) | `{thread}` |
| `comment_update` | `{artifactId, threadId, projectId?, replyId?, body?, anchor?}` (`replyId` targets a reply; `anchor` only valid without `replyId`) | `{thread}` or `{reply}` |
| `comment_delete` | `{artifactId, threadId, projectId?, replyId?}` | `{deleted: true}` |

`artifact_capabilities` gains `comments: {maximumBodyCharacters, maximumAnchorBytes, anchorRule: "opaque; top-level point.x and point.y must be 0..1"}` so an agent can read the limits before writing.

The artifact route of the `artifact-server` Agent Skill gets one paragraph: after publishing, call `comment_list` on the previous version to see whether reviewers left open threads, and reply or resolve as appropriate. No auto-reply behavior.

## 9. Web application

Two surfaces.

**Comments tab** in `apps/web/src/review/review-comments.tsx`, inside the canonical Review inspector:

- Thread list across all versions, newest activity first, filter by state and by version, with a "review this version" link per thread.
- Thread detail: body, author, anchor summary, replies, reply box, resolve/reopen button, edit (author only) and delete (author or admin).
- Version cards show open-thread count.

**Review view**, a new app route (added to the server shell-route allowlist) that shows one exact HTML version with Plannotator-grade in-page commenting: crosshair pinpoint mode, hover outline box with the element-label pill, click to pin, numbered speech-bubble markers at the anchored elements, text-selection highlights, a compose popover at the pin, and a synced thread panel beside the page. Selecting a pin focuses its thread; resolving hides or dims its marker. Non-HTML entries (images, PDFs) fall back to the Comments tab with whole-file anchors.

The thread panel is an active review queue: it opens on **Open**, resolving a
thread removes it from that queue, and **Resolved** keeps completed conversations
available as history. **All** remains available for context but groups every open
thread before resolved threads. Comment badges inside Review count open work;
catalog cards continue to show total comment history.

The review route owns the viewport instead of rendering inside the management
application shell. One compact viewer bar identifies the artifact and exact
version and exposes back, comments, version navigation, linked-source state,
sharing, and focus controls. The artifact is the only open surface by default.
Comments and version navigation open deliberately, dock beside the artifact on
wide screens, and overlay it on narrow screens. Focus mode removes both the bar
and side surfaces and shows three controls: **Comment** with the number of open
comments, **Share**, and **More**. The **More** menu has the way back to the
catalog, **All artifacts**, and the choice of the theme. A person can hide the controls in the menu. One visible button then shows
them again.
On a screen of 68 rem or less the controls show only their icons, in one row that
covers a small part of the page. The controls
leave while the person scrolls the page forward, and the same button takes their
place. They return when the person scrolls back, reaches the start of the page, or
selects the button. They stay for two seconds after the button, while the person
comments, and while a menu of the controls is open. The page reports only the
direction of its scroll, and a page cannot hide the button.
The bar also has the name of the artifact, the icon of its level of access, and
**Details**. On a screen wider than 1,180 pixels, **Details** and the panel of comments
leave focus mode and open the inspector beside the page.
A new comment does not leave focus mode. On a window wider than 68 rem, it has
[a small card](./single-application-administration-spec.md#a-new-comment-in-full-screen)
beside the selected part of the page. The mark of an existing comment and the number of
comments open [a card and a small list](./single-application-administration-spec.md#existing-comments-in-full-screen)
in the same way.
Outside focus mode, while the inspector is closed, the button that opens it shows
the number of open comments of the version, the same number as the **Comments**
tab. Without an open comment, or while the page hides the **Comments** tab, the
button shows no number. The button that closes the inspector shows no number,
because the tab is next to it.
**Full screen** in the header opens focus mode again. The state is URL-backed as `view=focus`. The link of an
artifact opens the current version directly in this
mode, so refresh, browser history, team sign-in, and shared review handoffs
preserve the same artifact and commenting surface. A link that also names a
version preserves that version.
A selection in the library opens the current version in focus mode. A selection in
the catalog beside the page opens it in the center, and the catalog, the header, and
the inspector stay in their state. On a phone the catalog covers the page, so a
selection there opens focus mode. In both cases Back returns to
the view before the selection.
The first shell slice adds no product-specific keyboard shortcuts; normal
browser focus and button semantics remain intact.

### HTML fragment navigation

In Interact mode, ordinary same-frame fragment-only links in HTML previews
perform a real same-document fragment navigation of the rendered document,
whose URL stays `about:srcdoc` with the new fragment. The browser scrolls to an
element ID or legacy named anchor, applies `:target`, records the fragment in
frame history, and fires `hashchange`, so hash-based routers inside an
artifact work. Encoded fragments and keyboard activation work; an empty or
`top` fragment returns to the top. Missing or malformed targets change only the
fragment and cannot navigate to the injected resource base URL. Authored
element and document click cancellation and Annotate mode retain ownership of
their gestures. Modified clicks, downloads, and other browsing targets retain
their authored behavior. The preview preserves stored artifact bytes, relative
resource resolution, the frame Content Security Policy, and the opaque-origin
sandbox.

### HTML links to other sites

In Interact mode, a click on a link to another site opens the address in a new
tab, with or without `target="_blank"`. This applies to `http`, `https`, and
`mailto` addresses. The page reports the address, and Review validates it and opens it without an
opener or a referrer. Review opens nothing without a recent click of the
person. The pop-up blocker of the browser limits the number of tabs for one
click. A page that cancels the click keeps it. The sandbox and the Content
Security Policy of the frame do not change.

A page of an artifact with a runtime declaration can read the documents of
people, and an address can carry them to another site. Review therefore shows
the host and the complete address outside the page, and it opens the address
only after the person confirms. The confirmation follows the rules for the
confirmations of page capabilities, in the
[capabilities specification](artifact-runtime-capabilities-spec.md). It needs
no capability in the declaration.

### HTML embedded pages

An HTML artifact can embed its own pages with `<iframe>`. Review loads them from
the content host, including lazy, script-created, and deeper nested frames. The
frame Content Security Policy permits only content hosts as frame sources, the
same hosts it already permits for scripts, styles, and requests. Every embedded
page inherits the opaque-origin sandbox. Pages from the application origin or
any other origin stay blocked.

The same rule lets an ordinary link open another page of the artifact inside the
preview in Interact mode. Review still names the file it opened, and comments
cannot be anchored to the linked page until the reader selects that file.

### Review route resolution

The project, artifact, and version named in a Review URL are authoritative. The
application resolves the artifact and version through their direct API routes;
the paginated catalog is navigation context only. A target that is not in the
loaded catalog may be shown as a pinned selected row after it resolves. An
unknown, deleted, cross-project, or mismatched target produces an explicit
unavailable state. It never selects the first catalog row or the current version
as a substitute.

### Exact-version sharing

Share receives the resolved selected version, not only the artifact's current
state. It starts with **Who can open it** and one action, **Copy link**. The link
is the address of the artifact, `/artifacts/:artifactId` (`AUTH-045`), so it
always opens the current version. If the person views another version, Share says
so. The browser adds a selected manifest path when the current version has that
file and it is not the entry path. A new selection in **Who can open it** changes
nothing until the person selects **Save and copy link**, and the change names the
version and the setting that the person saw.

**Advanced** is closed at the start. It has the exact Review URL under **Link to
version N only**, with the selected path, the immutable content-origin link under
**Page without the bar**, the option **Open ready to comment**, the link to the
application window, and the prompt for an agent. **History** has a copy action for
the exact Review URL of each version. Agent prompts lead with the exact Review URL.
Share remains unavailable until the selected version resolves.

### Complete version downloads

Review provides **Download** in standard and full-screen modes. For an artifact
with one file, the action downloads that original file with its original base
name. For an artifact with multiple files, the action downloads a ZIP that
preserves every manifest path and byte from the selected immutable version.

The application origin applies the same artifact-read authorization as version
history. It streams the ZIP from the saved manifest and blob store. The browser
does not rebuild the archive or hold all source files in memory. Downloading
does not open comments, change the selected version, or leave full-screen mode.

### Complete Review conversations

Review displays every reply under its root comment without a second expansion
step. An authorized reviewer can create replies on open threads, edit their own
replies, and delete replies allowed by the existing authorship and artifact
management rules. Reload and incremental polling refresh both thread summaries
and reply bodies, so Review never shows a reply count without the corresponding
conversation.

### Mentions

A person can mention agents and members in a comment or in a reply. The names of
agents are `@claude`, `@codex`, `@opencode`, `@pi`, and `@agent`, which is each
agent. A member has the display name as the label.

**How a comment stores them.** The body stays plain text. The request that creates
or edits a comment has a list `mentions` with the ID of each member and the name of
each agent. The server refuses a mention when the body does not contain its label
after an at sign, so that the readers see who the comment calls. A comment has at
most 20 mentions.

**Who can mention.** Each person who can comment can mention a member. Only a person
who signed in can mention an agent. A key cannot, because two agents could then
answer each other without an end.

**Who can be mentioned.** Another active member who can open the artifact now: a
member who can enter the project, and who can read a restricted artifact. The search
gives the name and the email, as the search for people in a closed project does,
because two members can have the same name.

**What an agent gets.** A mention waits until an agent that answers to its name asks
for work with `dispatch_inbox` or with the claim of a bridge. The words of the kind
and of the display name of an agent are its names, and each agent answers to
`@agent`. The first agent gets the comment as a dispatch of the kind
`comment_mention`, with the artifact, the version, the selected passage, the thread,
and the text. An agent with a key of a person gets only the mentions that this
person wrote. An agent with a service key gets the mentions of each person. An agent
that cannot read the artifact gets nothing.

The thread stays open, and other people can continue in it. If the agent stops
before its report, the mention waits again. After 7 days without an agent, and while
the thread is resolved, no agent gets it. Work that a person sent to one agent comes
first.

An agent can also read the comment with `comment_list` and answer it, without its
inbox. After the reply of an agent, the mention does not wait, so no agent does the
work again. The reply of a person and the reply of the agent that wrote the comment
answer nothing. A comment that mentions two agents continues to wait, because the server
does not know which of them answered.

**What a member gets.** A list of the newest 50 comments that mention the member or
reply to a comment of the member, with the number of unread ones. Each reply gives the
author of the thread one notice, also when it mentions the author, and an edit of the
reply keeps the notice. An own reply gives no notice. A reply of an agent with a key of
the author does. `reason` in the answer is `mention` or `reply`. The list shows only artifacts that the member can
open now. The server sends no email. The author does not see whether the member read
the comment. A key of the member reads an empty list and marks nothing as read.

**What Review shows.** An at sign in the comment field opens a list of agents and
members. The arrow keys select, and Enter or Tab writes the name. A complete name
that the person writes without the list is also a mention. When two members have that
name, only a selection in the list mentions one of them. Below the field, Review
names the agents that the comment mentions and the members who will get a notice, and
it says when no connected agent answers to a name. After the comment is stored, only
its author reads which members got a notice. A stored comment marks its mentions and shows what happened to each agent:
waiting, getting the comment, got it, failed, or no agent in 7 days. A mention that an
agent answered shows no state, because the answer is below it.

A comment that a page proposes mentions nobody, because the page wrote the text. The
browser tools for agents (WebMCP) also mention nobody.

| Route | Use |
| --- | --- |
| `GET /api/v1/artifacts/{id}/comment-mentions` | The mentions in the comments of an artifact, with the state of each agent |
| `POST /api/v1/artifacts/{id}/comment-mentions/find` | Find agents and members for a text |
| `GET /api/v1/mentions` | The comments that mention the caller, and the replies to the comments of the caller |
| `POST /api/v1/mentions/read` | Mark one of them, or all of them, as read |

### Choose the passage of a comment

The button Comment starts Comment mode. A hint over the page then says what to do:
click a passage, tap it, or choose it with the keyboard. The hint goes away with the
first selection and with the end of Comment mode, and a click goes through it.

A passage is a block with its own text, an image, or a control that a person can see.
When a person starts Comment mode with the keyboard, the focus goes to the first
passage in the window. Tab and Shift+Tab move to the next and the previous passage.
The arrow keys do the same, and Home and End go to the first and the last one. Enter
opens the editor. When the editor closes, the focus returns to the passage. Escape
ends Comment mode. Before the first passage and after the last one, Tab leaves the
page. Outside Comment mode, each key keeps its function in the page.

A script in the sandbox of the page finds the passages and moves the focus. It gives
the element to the viewer with an event, and the viewer draws the outline and makes
the anchor, as it does for the pointer. The page can send the same event. This gives
it nothing new, because a page can also click its own elements.

The viewer shows the name of an element, such as "Paragraph", in the language of the
person. A stored comment keeps the English name, so its text and its draft do not
depend on the language.

### Comments of other versions

A comment stays on the version that the person read. The current version also lists the
open comments of the other versions, after its own, because a new version often comes
from an agent that answers them. Each one names its version. A person can answer,
resolve, reopen, and send it there, and **Open version** shows it beside the page that it
is about. The page has no mark for it, because its passage can be different now. An
earlier version lists only its own comments. The browser tools for agents (WebMCP) read
only the comments of the version on the screen.

### The place of a comment in a page that changes

A page can write its text after it gets its data. The viewer keeps a comment whose text
is not there yet, and searches again when the page changes. Until then, the comment says
that its location is unavailable. The mark goes beside the text. It can use the free space
of the boxes around the text, such as the end of the line of a list item, and it covers no
other text and no control. The empty part of the label around the text is also free space,
because a task with a check box usually has its text in a label.

### The name of the local agent

The agent that uses the token of a local server has the name **AI agent of this server**
in each part of Review, also in comments, replies, and notices. The API keeps the name of
the account.

### Numbers and times

The list of artifacts and the bar of the current version count the same comments: open
ones that no agent has now. The list adds all versions of the artifact. The filter for artifacts with comments
also finds an artifact that has only resolved comments. A comment and a reply show the
time when the person wrote them. A later reply or edit does not change that time.

### Dispatch-bound comment deletion

A dispatch package is an immutable delivery and audit record. A comment thread
that belongs to a `queued`, `claimed`, or `delivered` dispatch cannot be deleted
individually or by bulk clear. Single deletion returns
`409 DISPATCH_STATE_CONFLICT`; bulk clear leaves the thread in place and includes
it in `skippedDispatched`. Deletion becomes available after the dispatch is
`addressed`, `failed`, or `canceled`.

Every persistence backend decides dispatch membership and deletion in one
atomic write transaction. A concurrent send and delete therefore commits one
complete outcome: either the immutable dispatch retains an existing thread, or
the deletion wins and dispatch creation is rejected. The server never rewrites
an existing dispatch package to remove a deleted thread.

`apps/web/src/api/client.ts` gains the eight comment calls plus the file read, with zod schemas mirroring section 7.

## 9a. Review viewer architecture

The in-page experience reuses Plannotator's own HTML annotation machinery (`@plannotator/ui@0.30.0`, `components/html-viewer`: `HtmlViewer`, `bridge-script`, `srcdoc`, `useHtmlAnnotation` — a props-driven host surface since 0.29.0). Its security model transplants unchanged: the artifact document is rendered from a **`srcdoc` iframe with `sandbox="allow-scripts"` and no `allow-same-origin`** — an opaque origin holding no credential and no reachable API — with the annotation bridge script and CSS spliced into `<head>` and every bridge message source-checked and shape-validated on both sides. The page DOM is never mutated; hover and pins are fixed-position overlay layers.

The frame chain solves the app-shell CSP problem without weakening it:

```
app shell (strict CSP, unchanged)
└── iframe /review-frame          same origin; its own document CSP permits the inline
    │                             bridge and artifact styles/scripts inside its subtree
    └── iframe srcdoc, sandbox="allow-scripts"   the artifact + bridge (opaque origin)
```

- `/review-frame` is a second Vite entry in `apps/web`, served by both the Node asset handler and the Cloudflare worker with its own headers: a content-permissive CSP (inline scripts and styles allowed, wide `img-src`/`font-src`/`media-src` — the content domain serves artifacts with no CSP at all today, so this grants the sandbox nothing new) and `frame-ancestors 'self'`. The app shell's own strict CSP is untouched; `default-src 'self'` already permits framing a same-origin document.
- The app fetches HTML over the section-7 file route and hands the bytes to `/review-frame` by `postMessage`; `/review-frame` renders `HtmlViewer`, which builds the injected `srcdoc`.
- Public current versions use their immutable version origin as the injected base. Private and historical versions use a short-lived preview lease. The lease token is an opaque content-host label, is bound to one exact immutable version and principal, permits only `GET` and `HEAD`, and can return only paths in that version's manifest. The base includes the selected HTML entry's directory so both relative and root-relative references stay on the leased version origin.
- Preview leases are persisted as exact-version content sessions but are resolved by their own host-label route. They are never set as cookies, never appear in the Review URL, do not authorize application APIs or another version, expire after the bounded preview lifetime, and return private `no-store` responses. The raw exact-version bootstrap and host-only `SameSite=Strict` content cookie remain unchanged for top-level raw navigation.
- Host↔frame protocol (versioned, source-checked both ways): parent → frame `init {html, theme tokens, annotations, readOnly}`, `annotations-changed`, `focus {threadId}`; frame → parent `ready`, `draft {anchor, originalText, targets}`, `submit {anchor, body, targets}`, `select {threadId}`, `resize`. The frame never sees a credential; every comment API call happens in the app document.
- Anchors ride the bridge's fail-closed `HtmlElementAnchor` builder unchanged and are stored in the Workspaces wire shape (`originalText`, `htmlAnchor`, `htmlAdditionalTargets`, top-level `point` 0..1), so the server's opaque-anchor rule needs nothing new.
- What this does not touch: raw content sessions stay `SameSite=Strict`, host-only, and top-level only; preview leases create no cookie; content responses gain no application credential; `SEC-001`'s hostile-artifact posture is preserved because artifact JavaScript executes only inside the opaque-origin sandbox and the lease can read only the exact bytes already being reviewed.

## 10. What is out, and how it is sliced

Not in this spec at all: reactions, edit history, notifications outside the application, email, Slack, live push or WebSockets, nested threads, per-artifact permissions, agent auto-replies, activation of threads for agents.

Slicing is decided iteratively by the implementer, each slice verifiable end to end and green under `pnpm verify:iteration` before the next starts. The natural order, subject to change as the work reveals more:

1. Model, `CommentRepository` on SQLite, `ArtifactCommentService`, HTTP routes, conformance tests `CMT-001…011` on SQLite. Whole-file anchors only.
2. MCP tools and `artifact_capabilities` update; the Agent Skill paragraph; `CMT-012`.
3. Postgres and D1 repositories through the existing external-storage and Cloudflare harnesses.
4. Web application Comments tab (section 9).
5. In-page anchoring: rendering and placing anchors on the served content (click an element, select text). This is the "review bridge" already specified as `PLN-009/010`; it needs an isolated review origin, no reusable credential in the page, and hostile-JavaScript tests (`SEC-001`). It sits on top of this model without changing it: it starts emitting and rendering `htmlAnchor` / `startMeta` anchors instead of `{kind:"page"}`.

Later candidates: PDF page and region anchors, video timestamps (Plannotator's `{kind:'video', timestamp}`), a cross-artifact `GET /api/v1/comments?state=open` inbox.

## 11. Conformance requirements to add

Module `artifact-comments` (new entry in `allowed_modules`). Deployments `*all`.

| ID | Kind | Behavior (short) | Failure test |
| --- | --- | --- | --- |
| CMT-001 | behavior | A comment thread is created on one exact saved version and continues to reference that version after later publishes and restores. | Publishing v2 and restoring v1 change nothing on a thread made on v1; a thread on a nonexistent version is rejected. |
| CMT-002 | behavior | A thread may name one manifest entry path inside its version; the path is validated against that version's manifest. | Unknown path → `INVALID_COMMENT`; no thread created. |
| CMT-003 | behavior | Anchors are opaque up to 16 KiB; a top-level `point` must have `x` and `y` in 0..1. | Oversize anchor and out-of-range point are rejected; the anchor is otherwise stored byte-for-byte. |
| CMT-004 | behavior | Replies are one level and only on open threads. | Reply on resolved thread → `COMMENT_RESOLVED`; concurrent resolve-and-reply never leaves a reply on a resolved thread. |
| CMT-005 | behavior | Resolve and reopen are the same `PATCH {state}`; both record who and when. | Invalid state value rejected; a resolved thread lists as resolved from every backend. |
| CMT-006 | security | Reading comments requires artifact read authority; comments never appear on the content origin or through a public link. | Public-link viewer and anonymous request get 401/403; content-domain routes never return comment data. |
| CMT-007 | security | Creating threads, replies, resolves, and reopens requires a direct human member or `comment:write`. | A key with only `artifact:read` is denied. |
| CMT-008 | security | Only the author can edit a thread or reply; the author, a human administrator, or `artifact:manage:any` can delete one. | Another member's edit and delete are denied; an administrator's edit of someone else's comment is denied while the administrator's delete succeeds and is recorded. |
| CMT-009 | security | Every comment operation is project-scoped; a cross-project or cross-installation id fails as not-found without disclosure. | Same ids under a different `projectId` → 404. |
| CMT-010 | behavior | Creates are idempotent by `Idempotency-Key`; replay returns the original with `replayed: true`. | Same key with a different body → `IDEMPOTENCY_CONFLICT`; no duplicate row. |
| CMT-011 | behavior | Every comment mutation appends an attributed action record with the thread's artifact and version. | A mutation cannot commit without an action record (same transaction). |
| CMT-012 | behavior | The HTTP API, MCP tools, and web application expose the same operations with the same authorization; `?since=` and cursor paging return every change at least once for a poller that resumes from the time its previous pass started. | MCP and HTTP produce identical results for the same principal; a poll resuming from the previous pass start misses no update. |
| CMT-013 | security | The version file route serves exact manifest-entry bytes to artifact-read principals with non-renderable headers on the app origin, and never on the content domain. | Anonymous, public-link, and read-incapable-key requests are denied; the response cannot render as a document on the app origin; unknown paths 404 without disclosure. |
| CMT-014 | security | The review viewer executes artifact HTML only inside an opaque-origin sandboxed document that holds no credential; comment writes happen only in the signed-in app document. | Hostile artifact JavaScript cannot reach the app origin, the comment API, cookies, or storage from inside the viewer. |
| CMT-015 | behavior | Review routes use the dedicated artifact-first viewport shell, with comments and version navigation closed by default, compact version and linked-source context, responsive on-demand surfaces, sharing, and reversible focus mode. | Management chrome or a permanently open side surface cannot displace the artifact, narrow screens cannot make a docked panel crush the artifact, and focus mode cannot leave the viewer without a visible way back. |
| CMT-021 | behavior | Review downloads one original file or a path-preserving ZIP of the selected immutable version in standard and full-screen modes. | Unauthorized or mismatched artifact, project, and version requests return no archive; downloading cannot open comments, change the selected version, or leave full-screen mode. |
| CMT-026 | behavior | In Comment mode, a person selects a passage, opens the editor, and returns to the passage with the keyboard only. | Outside Comment mode, and before the first or after the last passage, Tab keeps its usual function; the script leaves no attribute on the page. |
| CMT-027 | behavior | Comment mode says what to do over the page, and the names of the elements are in the language of the person. | The hint takes no click and goes away with Comment mode; a stored comment keeps the English name. |
| CMT-028 | behavior | The author of a comment gets one notice for each reply of another person or of an agent. | An own reply, a reply to a third person, a deleted reply, and an artifact that the author cannot open give no notice. |
| CMT-029 | behavior | The author of a mention reads which members get a notice, before and after the comment is stored. | An edit promises no second notice, and a mention of an agent promises none. |
| CMT-030 | behavior | The list of artifacts and the bar count the same open comments, and a comment shows when the person wrote it. | A resolved comment does not count, and its artifact still has comments in the filter. |
| CMT-031 | behavior | The current version lists the open comments of the other versions with their replies, and a person answers and resolves them there. | An earlier version lists only its own comments, and a resolved comment does not go to the new version. |
| CMT-032 | behavior | A comment keeps its place on a text that the page writes later, and its mark is beside the text. | A comment on a text that never comes says so, and a mark covers no other text. |
| CMT-033 | behavior | The reply of an agent answers a mention that the agent read without its inbox. | A mention of two agents, and a mention that only a person answered, still wait. |

`SCP-003` is edited to keep notifications and workspace collaboration excluded. `PLN-003` moves comments and replies to Artifact Server's column and its acceptance tests are rewritten. `AUD-001` gains the six comment action kinds in its behavior test.

Tests are named by requirement ID as the ledger requires (`tests/conformance/cmt-001-exact-version-thread.test.ts` and so on), run against the SQLite repository directly and through the HTTP app; the Postgres and D1 repositories run the same repository suite through the existing external-storage and Cloudflare test harnesses. New requirements enter the ledger as `specified` with empty evidence; statuses move only on real recorded runs (the validator rejects hand-written evidence). Browser requirements use the same IDs in Playwright test titles, and the browser evidence writer records those passing runs in `project/evidence/browser.json`.

## 12. Acceptance walk-through (what "done" looks like for the API and MCP)

From Claude Code with the Artifact Server MCP server:

1. `artifact_create_upload` + `artifact_commit_upload` publish `report.html` → `art_1`, `ver_1`.
2. `comment_create {artifactId: art_1, versionId: ver_1, path: "report.html", body: "Axis label wrong"}` → `cmt_1`, `replayed: false`. Same call again with the same key → `replayed: true`, same id.
3. A second member (browser, Comments tab) replies "Fixed in next publish". Agent `comment_list {since: <t>}` sees the thread with `replyCount: 1`.
4. Agent publishes `ver_2`. `comment_get cmt_1` still says `versionId: ver_1`; the thread's version link opens v1.
5. Agent `comment_resolve {resolved: true}`. Member's reply attempt now returns `COMMENT_RESOLVED`. Member reopens from the UI; reply succeeds.
6. A key with only `artifact:read` gets `AUTHORIZATION_DENIED` on `comment_create`. A public-link visitor sees the page and no comments. The second member cannot edit the agent's thread body; an administrator cannot edit it either but can delete it.
7. `GET /api/v1/artifacts/art_1/actions?kind=comment_create` shows the create with the agent's principal and the human authorizer.

All of that runs on SQLite locally and on the compact Compose image without new configuration.

## 13. Confidence notes: verified against code vs. assumed

Verified in the current checkout (`main` at `4c72ff4`):

- `Principal` has no display name (`src/core/identity.ts:37-44`); members list is administrator-only (`installation-access.ts:537-542`); so denormalizing `displayName` on the row and adding it to `Principal` is required, not optional. Principal is serialized in `src/mcp/create-mcp-http-adapter.ts:35-48` and `src/cli/cli-profile-credential.ts:53-66`; both need the optional field.
- Authorization policy is one service with named requirements (`authorization.ts`); adding two requirements and one capability fits the pattern; capabilities are a closed set in `identity.ts:23-30`.
- Repository ports are Promise-based interfaces in `src/core/ports.ts`; the application wraps them in Effect (`artifact-management.ts:112-170`); three backends exist (`sqlite-artifact-repository.ts`, `postgres-artifact-repository.ts`, `deploy/cloudflare/src/d1-artifact-repository.ts`) with schema versions 4 / 3 / migrations list. `manifest_entries (version_id, path)` is the primary key, so path validation is a point lookup.
- The `actions` table already carries `version_id`, `principal_id`, `authorized_by_principal_id`, `idempotency_key` (`sqlite-artifact-repository.ts:1969-1979`), so comment audit rows fit without a schema change; `ArtifactActionKind` is a closed set in `model.ts:10-16` that the web UI labels.
- HTTP mutations use `Idempotency-Key` header + zod bodies + `runHttpApplicationEffect` (`create-http-app.ts:1094-1179`); MCP tools use `noun_verb` names, `idempotencyKeySchema` 16..200, and `toolResult` (`artifact-mcp-server.ts:769-800`).
- Archived projects reject new work through `resolveActiveProject` (`project-management.ts:160-170`); tombstoned artifacts are hidden by `findArtifact` and visible through `findArtifactForAdministration`.
- The web app has a canonical Review inspector with comments and versions (`apps/web/src/review/review-app.tsx`), while untrusted content stays in the isolated Review frame. Comment writes therefore remain in the trusted application and in-page anchoring remains its own slice.
- Conformance IDs, statuses, modules, and required source sections are enforced by `project/spec/conformance.yml` structure; `SCP-003` and `PLN-003` are the two entries that contradict this spec.

Assumed, to confirm during implementation:

- `node_modules/effect/AGENTS.md` conventions for the new service (must be read completely before writing the service; the shape above copies `ArtifactManagementService`).
- Whether D1's transaction primitive (`batch`) is enough for the resolve-versus-reply race in CMT-004 without an extra state check on the reply insert (`INSERT … SELECT … WHERE state = 'open'` works on all three backends and is the plan).
- The web UI's `ActionHistory` will need a label per new action kind; trivial but not yet checked line by line.

## 14. Decisions recorded (owner, August 17, 2026)

1. Workspaces integration is out of scope for this work. The value taken from Workspaces is the shared data model and vocabulary only.
2. Permissions: any member (or `comment:write` key) can create, reply, resolve, and reopen. Only the author can edit their own comment or reply. Administrators can delete any comment but cannot edit anyone else's.
3. Slicing is the implementer's call, made iteratively (section 10). Implementation has not started.
