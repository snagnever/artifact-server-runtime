# 0054: Review has short motion that does not change the layout

**Status:** Accepted
**Date:** December 27, 2026

Adds ADM-014. The contract is in the
[administration spec](../single-application-administration-spec.md#motion).

## Decision

1. Menus, dialogs, notices, the content of a tab, **Advanced**, the page, and a drawer
   on a narrow screen appear with motion of 120 to 220 milliseconds.
2. The motion changes the opacity, the position, and the background color of a catalog
   row. It does not change a width or a height in each frame.
3. The comments in full screen slide over the page. The page gets its new width one
   time, after the slide.
4. The text about a load appears after 200 milliseconds.
5. Nothing moves when the device asks for less motion.

## Why

Share and the filter moved, and the other menus and the dialogs did not. In full screen
the page got its new width before the comments came, so an empty area showed for a
moment, and the comments disappeared at once when they closed.

## Recorded decisions

### CSS, and no library

The browser can move the opacity and the position without a new layout. The one part in
code is a drawer that closes: it stays in the page for 160 milliseconds, without focus
and without input.

### Rejected motion

- **The width of a docked panel.** The page of the artifact gets a new layout in each
  frame. In a test with a table of 400 rows, that added 45 layouts and 49 milliseconds.
- **A moving highlight during a load.** It uses the processor while the person waits.
- **Rows that appear in sequence.** The catalog reads its list every 15 seconds, and
  the person waits to read.

### A focused panel gives the focus back at once

A drawer that leaves is inert. The focus goes to the control that opened the drawer when
the person closes it, and not at the end of the motion.
