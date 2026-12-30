# 0070: Themes, a brand color, and a logo for each workspace

**Status:** Accepted
**Date:** December 30, 2026

Adds ADM-024 to ADM-027 and extends
[decision 0058](./0058-the-look-of-review.md). The contract is in the
[administration spec](../single-application-administration-spec.md#appearance).

## Decision

1. An administrator chooses the theme, the brand color, and the logo for all members of
   an installation or of a workspace.
2. The operator of a server sets the theme and the color that apply without a choice.
3. Light and dark stay a choice of each person. Their name in the interface is **Mode**.

## Why

The owner asked for themes that set the look and feel of the system, for all of it and
for each workspace. The owner compared four levels of choice and selected themes, a brand
color, and a logo.

## Recorded decisions

### A list of themes and one color, not a free design

Eight themes have colors that tests check on each background. A person who edits each
color can make a screen that nobody can read. One brand color is sufficient to recognize
a company, and the product adapts it until the text is readable.

### Terracotta, a theme that is near the look of Claude

The owner asked for a theme in which a person who uses Claude is at ease. Terracotta has
a warm ivory or charcoal ground, serif titles, round corners, and one terracotta action.
It has no name, logo, or font of Claude. The action is darker than usual in such a look,
because white text on it needs a contrast of 4.5.

The owner then chose Terracotta as the look of each server without a choice. An
administrator, or the operator, can select **Original** to have the violet look again.

### The color is adapted in one place

`src/core/brand-color.ts` calculates each color from the brand color, the theme, and the
mode. Review, the samples in Settings, and the pages of the server use the same function.
The colors of the themes are in the styles and in a table, because a page of the server
loads no styles of Review. A test compares them.

### No migration

`installation_settings` already has one row for each setting of an installation. The
theme, the color, and the two logos are four more rows. A logo is text in base64 with its
version and its type at its start, so a page load reads 64 characters and not the image.

### The look is public

The sign-in screen needs the theme and the logo before a login. The response has no name
of a person and no name of a workspace.

### The first screen has the correct look

The policy of the page permits no script in the document. The browser keeps the last
look, so only a first visit asks the server first, and it waits a maximum of 500
milliseconds.

### No choice for each person

A member who changes the theme sees other colors than the instructions and the images of
their team. **High contrast** for one person is a possible later addition.

### What this decision leaves out

The operator cannot set a logo for all workspaces. The Helm chart and the Pulumi programs
have no value for the two variables. The pages of the account host and the page of a
refused sign-in have the colors of the theme, but not its letters and no logo. A Markdown
artifact in Review has the colors of the theme and keeps its letters. The tab icon and
the icon of an installed application do not change.
