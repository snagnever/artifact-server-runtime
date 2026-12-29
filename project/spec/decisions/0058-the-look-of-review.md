# 0058: Review has its own look, line icons, and a catalog by period

**Status:** Accepted
**Date:** December 28, 2026

Adds ADM-018 and one more exception to [decision 0055](./0055-short-motion-in-review.md).
The contract is in the
[administration spec](../single-application-administration-spec.md#the-look-of-review).

## Decision

1. Review and Settings have one warm ground without lines between their parts. Violet
   marks the main button and what is selected.
2. The text uses Figtree, and the code uses IBM Plex Mono.
3. All icons are thin lines from Lucide. The icon of a control moves when the pointer
   comes to it and on a click.
4. The catalog has one line for each artifact, under the period of its date. The details of the
   open artifact are under its name, and the author of a comment is under its text.
5. The three levels of access are **Private**, **Company**, and **Public**, each with its
   own icon.

## Why

The colors, the font, the icons, and the shape of the screens were the same as in the
original project. The name and the mark were already different. The owner of this product
chose each part from proposals.

## Recorded decisions

### Private and Company had the same icon

A lock was on artifacts that only the owner sees and on artifacts that all members see. A
person could not see the difference in the catalog. The former names, Restricted, Members,
and Public link, did not form one scale.

### The catalog shows only the exceptions

Most artifacts have the level of a new artifact. An icon on each of these rows does not
help to find the other two levels. For the same reason, the number of comments has no icon.

### "Close link" in place of "Make private"

The action takes an artifact from **Public** to **Company**. "Private" is now the name of
another level, so the action has another name.

### The theme is not in the catalog

The choice of the theme is in both **More** menus, on the bar, and in Settings.

### CSS moves the icons

The pressed state of a control removes the animation, so the animation starts again when
the person releases the button. No script and no library is necessary. A touch screen
keeps the pointer state after a tap, so the icon moves one time.
