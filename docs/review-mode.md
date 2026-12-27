# Review mode

HTML artifacts have two Review modes. **Interact** lets clicks reach the artifact, so people can use the page. **Annotate** captures clicks for comments. Select **Comment** to start Annotate. Select it again, or press Escape, to return to Interact.

Every artifact has a default `reviewMode`: `annotate` or `interact`. A new artifact without an explicit choice uses `interact`. After the upgrade to this version, an artifact from an earlier version also uses `interact`, unless a person changed its default before. The default belongs to the artifact and remains through publication and restore of immutable versions.

## Review a file

Open a Review link to use the current version of the page. A link with `version` in its address always shows that version. In full screen, open **Comments** to see the discussion. On a phone, **More** also gives you access to files and downloads. If a page asked for your permission, **More** has **Page permission**, where you can change your answer. Use **Exit full screen** to return to the workspace.

- Select **Comment**. Then select text or a page element. Check the excerpt, add another target if needed and select **Post comment**. A numbered marker opens its thread. Use **Add a comment** in **Comments** for a note about the version as a whole.
- Use **Cancel** on an unfinished reply to keep a local draft. Select **Resume reply** on that thread to continue. **Discard** removes the draft.
- In **Files**, choose the file you want to preview. You can download that file or download the version as a ZIP when it contains several files.
- In **History**, select **Versions** to compare two versions, or to copy the link of one version. Select **Activity** to see what happened. Opening an older version leaves the current release alone. **Make current** requires confirmation.
- Drag a panel divider to change its width. Shift-click it to restore the default. With the divider focused, use the left and right arrows to resize it or **Shift+Enter** to reset it. A plain click or **Enter** closes the panel.

Open **Keyboard shortcuts** in the catalog footer to see the available keys or turn off single-key shortcuts. When those shortcuts are enabled, **?** opens the same list.

## When a new version arrives

An agent can publish a new version while you have the artifact open. Review checks each 7 seconds.

- In **Interact**, the page changes to the new version. Review puts the values that you typed in the same fields. It does not keep passwords, one-time codes, card numbers, or files.
- In **Annotate**, the page stays on its version, because each comment belongs to a version. Select **Open version N** in the notice to change, or **Stay here** to hide the notice.
- A link that names a version stays on that version and shows the same notice.

A reload shows the current version, unless the address names a version.

## Share a review

Open **Share** and select **Copy link**. The link always opens the current version, also after a later publication. To start with comments, choose **Annotate** under **Open in** before you copy the link. This choice has no effect on the saved default.

If you view an earlier version, **Share** also shows a link for only that version. **History** has a link for each version.

| Destination | What the recipient opens |
| --- | --- |
| Link to this page | The current version in Review with its discussion, subject to the recipient's access. |
| Version N only | The selected version and file in Review. Each later publication leaves this link unchanged. |
| Latest release | The current release without Review. This address follows later releases and works while the release is public. |
| Raw version | The selected version's entry file without Review. For a private version, first open the raw artifact from Review to authorize the browser. |

If the page has views with a name, such as `#costs`, the address of Review shows the name of the open view, and the Review link includes it. You can add a name to a link yourself.

**Details** shows the errors of the open page to the owner of the artifact and to administrators: scripts that failed, files that did not load, and addresses that Review blocks. Your agent can read the errors of the current version with `artifact_get`, so you can ask it to correct the page without a copy of the message.

**Manage access** changes who can open the artifact. Even while viewing an older version, the public link serves the current release. Check its version before saving. If the version or the audience changed, review the refreshed details and choose again.

## Choose a default when publishing

With the CLI:

```sh
artifactserver publish ./dist --name "Design proposal" --review-mode annotate
```

`--review-mode` applies only to a new artifact. It cannot be combined with `--artifact` when publishing a new version.

With MCP, include `reviewMode` in the `new_artifact` target of `artifact_commit_upload`:

```json
{
  "kind": "new_artifact",
  "name": "Design proposal",
  "reviewMode": "annotate"
}
```

The HTTP upload-commit request accepts the same field in `target`. A `new_version` target does not accept it.

## Change an existing default

Read the artifact to obtain its current version ID. Call `artifact_set_review_mode` with `artifactId`, `reviewMode`, `expectedCurrentVersionId`, a new `idempotencyKey`, and, when needed, `projectId`.

The HTTP equivalent is:

```http
PATCH /api/v1/artifacts/art_example/review-mode?projectId=prj_example
Idempotency-Key: example-review-mode-change
Content-Type: application/json

{"reviewMode":"annotate","expectedCurrentVersionId":"ver_example"}
```

The project query is optional. The operation requires artifact-management permission and checks that the current version still matches `expectedCurrentVersionId`. Reuse the idempotency key only for an exact retry. Changing the default records a `change_review_mode` action; it creates no version and changes no stored file bytes or version IDs.

## Override a mode in a link

Add `mode=interact` or `mode=annotate` to a Review URL. For example, add `&mode=annotate` to the returned `links.review` URL, which already has query parameters.

The initial mode is chosen in this order: a valid link override, the artifact's stored default, then `interact`. An invalid mode value is ignored. Review navigation preserves a valid override, and browser back and forward restore it. Changing the mode with **Comment** or Escape does not change the stored default. Refreshing Review data or changing the selected version does not reset a manual choice.

Mode selection changes HTML Review interaction only. It does not change artifact access, sandboxing, raw-content links, or the presentation of image and video previews.
