# Artifact Review mode

**Status:** Implemented with local tests; recorded evidence for the new default pending.
**Owner:** Artifact core and web application
**Companion documents:** [Product specification](./artifact-server-product-spec.md), [Media previews](./media-preview-spec.md), [Conformance ledger](./conformance.yml), [Decision 0037](./decisions/0037-artifact-review-mode-default-and-link-override.md), [Decision 0045](./decisions/0045-interact-default-and-current-version-links.md)

## Outcome

An HTML artifact opens ready for use. A reader selects **Comment** to comment on a part of the page, and Escape returns to use. An author can make an artifact open in Annotate instead, and a person can override the initial mode in a shared Review link.

## Artifact metadata

`ArtifactRecord.reviewMode` is required and is either `annotate` or `interact`. Creation inputs may omit it; omission means `interact`. The default belongs to the artifact, not a version or manifest, and survives new versions, restoration, and reads from SQLite, PostgreSQL, or D1. Each adapter has one migration that sets `interact` on each artifact with `annotate` that has no `change_review_mode` action (SQLite 32, PostgreSQL 31, D1 29). The stored data do not show if the author of such an artifact selected `annotate` at publication, so the migration changes these artifacts too. Idempotency records keep the mode of their first response.

Staged HTTP upload commit and MCP `artifact_commit_upload` accept `target.reviewMode` only for `target.kind: new_artifact`. CLI `publish --review-mode annotate|interact` forwards that creation choice. Publication digests include the mode only when it is `annotate`, so a retry without a mode matches a request from before the change of the default. Combining an explicit CLI option with `--artifact` is rejected rather than silently changing existing metadata.

## Change contract

`PATCH /api/v1/artifacts/:artifactId/review-mode` accepts `{reviewMode, expectedCurrentVersionId}`, the standard idempotency-key header, and an optional `projectId` query. MCP `artifact_set_review_mode` accepts the equivalent metadata plus `artifactId`, `idempotencyKey`, and optional `projectId`.

Both adapters use the normal artifact-management authorization and shared application operation. A stale expected current-version ID or an idempotency key reused with different input fails without changing the default or action history. An exact retry returns the original result. A successful change records `change_review_mode` with normal action attribution and does not create a version, move the current-version pointer, alter a manifest, or rewrite bytes. Archived-project and deleted-artifact rules remain the existing management rules.

## Browser contract

The initial HTML Review mode uses this precedence:

1. An exact `mode=annotate` or `mode=interact` query value.
2. The selected artifact's stored default.
3. `interact` when metadata is unavailable.

Invalid query values are ignored. Review URL construction retains a valid mode override when changing artifact, version, file, or focus view. Browser history restores the mode associated with its URL. Once the reviewer manually changes mode with **Comment** or Escape, data refresh and selected-version loading cannot overwrite that choice. Moving to another artifact without a link override uses that artifact's default.

One button, **Comment**, starts and stops Annotate in the workspace header and in the full-screen controls. Interact allows actual clicks to reach the isolated HTML frame; Annotate retains its current comment-selection behavior. Selecting a mode does not alter authentication, access settings, the frame sandbox, stored content, or native media presentation.

## Conformance

| ID | Contract |
| --- | --- |
| `ART-012` | Persist the artifact default, open each artifact without a selected mode in Interact, expose creation and management through supported adapters, preserve versions, and enforce normal authorization, concurrency, and idempotency. |
| `PRV-006` | Resolve initial HTML mode from URL and artifact metadata, allow real interaction, retain URL overrides through navigation and history, and preserve manual choices during refresh and version loading. |

The tests of both requirements pass on a local server. The status is `implementing` until evidence for the new default is recorded.
