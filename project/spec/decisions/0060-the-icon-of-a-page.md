# 0060: The page declares its icon, from a fixed list

**Status:** Accepted
**Date:** December 29, 2026

Adds RTM-039. Follows [decision 0059](./0059-the-page-fills-the-window.md).
[Decision 0061](./0061-an-agent-draws-an-icon.md) adds an icon from a parameter of the tools. The contract is in the
[page behavior spec](../artifact-page-behavior-spec.md#the-icon-of-a-page).

## Decision

1. The entry page of a version declares its icon with `<meta name="artifact-icon" content="…">`.
2. The name is one of 54 names of Lucide. Another name gives no icon, and the publication succeeds.
3. The server stores the icon with the version, as it does with the description.
4. The library and the list of Review draw the icon. Without one, they show the letter.

## Why

The owner of this product chose an icon of the subject as the first picture of each artifact in
the list. The letter of the name says nothing about the subject, and two artifacts often have the
same letter.

## Recorded decisions

### In the page, not in a parameter of the tools

The description of a page uses the same way. Each publication reads it: text, files, an upload, a
template, a linked file, the CLI, and a page that publishes. A parameter needs a change in each of
these operations, and in the stored state of an upload. The icon also stays with its version.

The cost is that a Markdown document cannot declare an icon.

### A fixed list, not each icon of Lucide

Review loads the drawing of each icon that it can show. A short list keeps this small, and the
complete list is short enough for the description of a tool. An agent can then select a name
without another call.

### An unknown name is not an error

An icon is less important than the page. A refused publication can stop the work of an agent
for a small detail. The result of `artifact_list` has `icon: null`, so an agent can see it.

### The color does not follow the subject

The ID of the artifact selects the hue, as before. A color for each subject gives the same color
to many rows, and the list then loses one of its differences.

### No icon for the old artifacts

The server does not guess an icon from the name or the text. An artifact gets its icon with its
next version.
