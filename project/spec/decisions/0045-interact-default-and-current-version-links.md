# 0045: An artifact opens ready for use, and its link follows the current version

**Status:** Accepted
**Date:** December 27, 2026

Changes ART-012, PRV-006, PUB-013, MCP-015, and CMT-017. Replaces the default of
[decision 0037](./0037-artifact-review-mode-default-and-link-override.md). The
contracts are in the [artifact Review mode spec](../artifact-review-mode-spec.md)
and the [comments spec](../artifact-comments-spec.md#exact-version-sharing).

## Decision

An artifact without a selected Review mode opens in `interact`. One button,
**Comment**, starts and stops Annotate.

The Review link that a person or an agent receives has no version, so it always
opens the current version. The exact link of a version stays available in
**History**, in **Share** when a person views an earlier version, and from
`artifact_open` with a `versionId`.

## Why

Most people open an artifact to use it. In Annotate, the controls of the page do
not respond, and the person must find the mode before they can use the page. A
person who wants to comment has one button for it.

A link to an exact version becomes old at the next publication. The person who
received it then sees an old page. An artifact has one address in the mind of
its readers, so the address shows the current page.

## Recorded decisions

### Existing artifacts change too

One migration sets `interact` on each artifact with `annotate` that has no
`change_review_mode` action. The schema revisions are SQLite 32, Postgres
migration 31, and D1 29. Before this change, publication did not record if the
author selected `annotate` or if the server used the default. Thus an artifact
that was published with an explicit `annotate` also changes. Its owner can
select Annotate again, and a later upgrade does not change it.

### Retries keep their original answer

An idempotency record keeps the mode of its first response. The publication
digest includes the mode only when it is `annotate`. A retry without a mode
therefore matches a request from before the upgrade. A retry that crosses the
upgrade with an explicit mode gets the conflict error of a changed request.

### A comment still belongs to one version

Annotate keeps the page on the version that the person reads, as RTM-028 says.
The prompt of **Review with an agent** names the exact version, because the
comments of the agent belong to that version.
