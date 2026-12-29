# 0061: An agent draws the icon of an artifact

**Status:** Accepted
**Date:** December 29, 2026

Adds RTM-040. Changes one point of [decision 0060](./0060-the-icon-of-a-page.md): the icon can now
also come from a parameter of the tools. The contract is in the
[page behavior spec](../artifact-page-behavior-spec.md#an-icon-that-an-agent-chooses).

## Decision

1. `artifact_publish_text` and `artifact_commit_upload` have an optional `icon`, and a new tool
   `artifact_set_icon` changes the icon later.
2. The value is a name of the list or a small SVG.
3. The icon belongs to the artifact and goes before the icon that its page declares.
4. The server accepts only a few elements, attributes, and values, and stores its own short form.

## Why

The owner of this product asked for an optional parameter with which the agent draws an icon. The 54
names do not include each subject. A Markdown document and an artifact from before RTM-039 had only a
letter.

## Recorded decisions

### On the artifact, not on the version

Saved versions never change, so an icon on the version could not help an old artifact. The icon that
a page declares stays with its version, as before.

### A new check, not the check of uploaded SVG files

`src/core/svg-safety.ts` accepts most of SVG, because a page shows such a file as an image. Review is
the trusted application and draws the icon in its own document, where the color of the row can apply.
A list of permitted values is safer there than a list of refused ones. Review builds React elements
from the values, so no text becomes markup.

### One color, and the line width of Review

The row gives the color, so each icon is correct in the light and the dark theme. An icon with its
own colors would need two forms. The width of the lines comes from Review, so the drawn icons and the
icons of the list look the same.

### A wrong icon is an error

An unknown name in a page gives no icon and no error. A parameter is different: the agent asked for
the icon in this call, nothing is stored yet, and the message says what to correct. Without an error,
the agent would not know that the picture is missing.

### No parameter in each publication tool

`artifact_edit_text`, `artifact_create_from_template`, `artifact_link`, and the CLI have no `icon`.
`artifact_set_icon` works after each of them.
