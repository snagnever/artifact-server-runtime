# 0056: The mark of the product is on the edge of the bar and opens like a book

**Status:** Accepted
**Date:** December 28, 2026

Adds ADM-016 and an exception to [decision 0055](./0055-short-motion-in-review.md). The
contract is in the
[administration spec](../single-application-administration-spec.md#the-mark-on-the-bar).

## Decision

1. The bar of the full-screen view has the mark. The mark is larger than the bar and
   passes over its top edge, as a bookmark passes over the edge of a book.
2. The mark leads to all artifacts, as the first control of the bar.
3. The mark falls closed, opens like a book, and the bar opens from it. This entry takes
   0.8 seconds and appears one time in each load.
4. While the **More** menu is open, the mark is on the top edge of the menu.
5. Nothing moves when the device asks for less motion.

## Why

The full-screen view did not show the product, and the way to all artifacts was only in
the menu. The owner of the product chose this form from four proposals.

## Recorded decisions

### A longer motion, one time

A motion of 220 milliseconds is too short to see the mark open. The longer entry does not
appear again, because it would then delay the person. The memory of the entry is in the
page and not in the storage of the browser.

### `clip-path` for the bar

The bar opens with `clip-path`. The browser paints the bar again in each frame, but it
does not calculate the layout again. A change of the width would do that.

### Two marks and one position

The menu is above the page, and the bar is in the page. One element cannot be in both
layers. The menu has its own mark, which starts at the position of the mark of the bar.

### Rejected places

- **The left corner of the menu.** The mark covers the first item.
- **The bar under the comments of a narrow screen.** The mark covers the last comment.
