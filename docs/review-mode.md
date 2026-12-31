# Review mode

HTML artifacts have two Review modes. **Interact** lets clicks reach the artifact, so people can use the page. **Annotate** captures clicks for comments. Select **Comment** to start Annotate. Select it again, or press Escape, to return to Interact.

Every artifact has a default `reviewMode`: `annotate` or `interact`. A new artifact without an explicit choice uses `interact`. After the upgrade to this version, an artifact from an earlier version also uses `interact`, unless a person changed its default before. The default belongs to the artifact and remains through publication and restore of immutable versions.

## Review a file

Open the link of an artifact. You see the current version of the page in full screen, and a bar with the name of the artifact and its controls. **All artifacts** shows the library: each artifact in one row, and on a wide screen the page of the row under the pointer. The icon of a row shows the subject that the agent selected or drew for the artifact. An artifact without an icon shows the first letter of its name. If you select a row, the artifact opens in full screen. The two buttons after the search change the icons of the rows to thumbnails, and your browser keeps the choice. A link with `version` in its address always shows that version.

- Select the name of the artifact to change it. Press **Enter** to save, or **Escape** to keep the old name. The link stays the same.
- The icon next to the name shows who can open the artifact. Select it to change this.
- **Comment** starts a comment on a part of the page. On a wide screen, the comment has a small card beside the selected part, and the page does not move. If comments are open, their number is next to **Comment** and opens a small list of them, and a row goes to its comment. The panel button of the list opens the complete discussion beside the page, with the resolved comments and the send to an agent. **Details** in **More** also leads to the comments. On a narrow screen, the comments open at the bottom of the page.
- **Share** changes who can open the artifact and copies its link.
- **More** has **Details**, which opens the panel with the owner, the history, and the files. It also has the download, the version history, and **All artifacts**, which opens the catalog. If the version has several files, **More** also has **View files**. **Hide this bar** leaves only a small button that shows the bar again.
- Keep the pointer on a control for one second to read what it does.
- On a narrow screen the bar shows only icons. The bar leaves while you scroll forward, and a small button stays in the corner. Scroll back or select the button to show the bar again. The bar stays while you comment or have a menu open.
- **Mode** in **More** has **Light**, **Dark**, and **Auto**, which follows your device. The choice applies to Review and to the page, and stays in your browser. The catalog and Settings have the same choice. An administrator chooses the theme, the brand color, and the logo for all members in **Settings > Appearance**. A page that its author made with only one theme does not change.
- Review uses the language of your browser: English, Spanish, or Brazilian Portuguese. **Language** in Settings has another choice for this browser. The content of an artifact does not change.

With the panels open, **Full screen** in the header shows the page without them. The buttons with a side panel hide or show the list and the panel. A narrow panel shows icons in place of the names of the closed tabs.

To review the page:

- Select **Comment**. Then select text or a page element. Check the excerpt, add another target if needed and select **Post comment**. The × next to a target removes it. If it is the only target, the editor closes and keeps your text for that target. A numbered marker opens its thread, where you can reply and resolve. Use **Add a comment** in the discussion for a note about the version as a whole.
- Use **Cancel** on an unfinished reply to keep a local draft. Select **Resume reply** on that thread to continue. **Discard** removes the draft.
- If the version has several files, choose the file you want to preview in **Details**, under **Files**. You can download that file or download the version as a ZIP. A version with one file has no **Files**.
- In **Details**, under **History**, open a version or copy its link. Opening an older version leaves the current release alone, and the header then shows its number. Select the number to go back to **History**. **Use this version** makes it the version that each person sees, after a confirmation. **Advanced** has the comparison of two versions and the activity.
- To send one comment to an agent, select ⋯ on the comment. The button above the list sends all open comments. After the first send, the filter has **Sent**. If no AI is connected, a link below the comments opens **Connect your AI** in **Settings**.
- In **Details**, you see the owner, who can open the artifact, its folder, and your answer to a page that asked for your permission. **See and change** shows what the page asks for, and changes your answer. **Advanced** has the entry file, the routing, the default mode, the tags, **View as member**, and the identifiers.
- **More** (⋯) in the header has the download, **View files**, **Open without the bar**, and **Reload comments**.
- Drag a panel divider to change its width. Shift-click it to restore the default. With the divider focused, use the left and right arrows to resize it or **Shift+Enter** to reset it. A plain click or **Enter** closes the panel.
- If the open page has errors, the owner of the artifact and administrators see them in **Details**: scripts that failed, files that did not load, and addresses that Review blocks. Your agent can read the errors of the current version with `artifact_get`, so you can ask it to correct the page without a copy of the message.
- The **Data** tab shows the owner and administrators what the page keeps for everyone. It appears only if the page keeps data.
- **Statistics** in **Details** shows the owner and administrators how many times other people opened the artifact, how many people that was, how many artifacts were made from it, and how many times a browser opened its public link. The visits of the owner do not count. The owner also sees who opened it. If you open an artifact of another person, **Details** tells you that the owner can see this. For the public link, the server stores only a total and nothing about the visitor.

**Advanced** in **Details** and in the filter of the catalog holds the technical items. It is closed at first. If you open it, your browser opens it on both screens until you close it.

The catalog updates itself: each 15 seconds while it is open, and at once when you return to the tab. The project picker shows only when there is more than one project. To add a project, open **Settings**, then **Projects**.

Administrators see the numbers of all artifacts in **Settings**, then **Statistics**. They can download the list as CSV, and they can hide from the owners who opened their artifacts.

Select **?** to see the keyboard shortcuts. **Help** in **Settings** has the same list, and it turns the single-key shortcuts off and on. **Help** also has links to the guides and to the source code.

Select the mark on the bar or above the list to close the open artifact and go back to the library.

## First steps

If the library is empty and you never connected an AI, Review opens **First steps** in place of the library. There you connect an AI, or select **See an artifact at work** to open an example. The example is an artifact of your own, and only you can see it. It teaches what a page can do, and you can change or delete it. **Compare with Claude Artifacts** shows the differences.

**Go to the library** opens the library. To see the first steps again, select the compass in the library, or **First steps** in **Help**.

## When a new version arrives

An agent can publish a new version while you have the artifact open. Review checks each 7 seconds.

- In **Interact**, the page changes to the new version. Review puts the values that you typed in the same fields. It does not keep passwords, one-time codes, card numbers, or files.
- In **Annotate**, the page stays on its version, because each comment belongs to a version. Select **Open version N** in the notice to change, or **Stay here** to hide the notice.
- A link that names a version stays on that version and shows the same notice.

A reload shows the current version, unless the address names a version.

## Share an artifact

1. Open **Share**.
2. Select who can open it: **Only me**, **Project: each person in this project**, or **Public: anyone with the link**.
3. Select **Copy link**. If you changed who can open it, the button is **Save and copy link**.

An artifact has one link, `/artifacts/ID`. It always opens the current version, also after a later publication.

| Person who opens the link | What the person gets |
| --- | --- |
| Signed in, and can see the artifact | The page with **Comment**, **Share**, and **More** |
| Not signed in, and the artifact has a public link | Only the page |
| Each other person | A sign-in. If the person has no access, a message says that the artifact is not available |

A member who is not signed in sees only the page of a public artifact. To comment, the member signs in at the address of the server and opens the link again.

If the version changed while you selected who can open the artifact, Review does not save the selection. Check the current version and select again.

**Advanced** has the other options:

| Option | Result |
| --- | --- |
| Open ready to comment | **Copy link** gives a link that starts in Annotate. The saved default does not change. |
| Page without the bar | The address of the files of this version. For a private version, a person must first open the version in Review. |
| Open as an app | The artifact in its own window, which a person can install. |
| Review with an agent | A prompt that gives an agent this exact version. |

To share one version and no other, copy its link in **History**. The recipient needs an account.

If the page has views with a name, such as `#costs`, the address of Review shows the name of the open view, and **Copy link** includes it. You can add a name to a link yourself.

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

Add `mode=interact` or `mode=annotate` to the link of an artifact. For example, add `?mode=annotate` to the returned `links.artifact` URL. The parameter `path` opens another file of the artifact.

The initial mode is chosen in this order: a valid link override, the artifact's stored default, then `interact`. An invalid mode value is ignored. Review navigation preserves a valid override, and browser back and forward restore it. Changing the mode with **Comment** or Escape does not change the stored default. Refreshing Review data or changing the selected version does not reset a manual choice.

Mode selection changes HTML Review interaction only. It does not change artifact access, sandboxing, raw-content links, or the presentation of image and video previews.
