# 0059: The page fills the window, and one panel has three tabs

**Status:** Accepted
**Date:** December 29, 2026

Adds ADM-019. Replaces points 1 and 4 of [decision 0056](./0056-the-mark-on-the-bar.md)
for the place of the mark. The contract is in the
[administration spec](../single-application-administration-spec.md#the-layout-of-review).

## Decision

1. Without an open artifact, Review shows a library that fills the window.
2. An open artifact fills the window. The comments and **Details** put a frame around it.
3. The frame starts with the list on the left. A person can hide the list and the panel.
4. The panel has **Comments**, **Data**, and **Details**. **History** and **Files** are parts
   of **Details**.
5. The bar has the name of the artifact and the icon of its level. It is 46 pixels high, and
   the mark is inside the bar.

## Why

The three columns had the same shape as in the original project, and they left the smallest
part of the window for the page. The owner of this product chose the full page from three
proposals, and the frame from three others.

## Recorded decisions

### Three tabs in place of four or five

A tab for the data would have been the fifth tab. The names did not fit in the panel in
Portuguese. A person opens the history and the files less often than the comments, and a
button outside the panel goes directly to each of them.

Other proposals were a clock icon at the end of the tabs, and a column of icons at the edge of
the window. The icons have no written name, so a person must learn them.

### The Data tab is not always there

Most artifacts keep no data. The tab appears after the server says that the page keeps
documents and that the person can read them. An empty tab does not help.

### The library does not open the first artifact

Review opened the first artifact by itself. The person then waited for a page that they did
not ask for.

### The page beside the list and the thumbnails are live

The server does not create pictures of pages. Review loads the page itself after 180
milliseconds, without a connection to its data. A thumbnail costs as much as an open page,
so it loads only when its row is in view, and **Icons** is the first choice.

### No version in the header

An artifact almost always shows its current version, so the number gave no information. A past
version is an exception that a person must see, and it keeps its number and **Past**.

### No button for the panel in the bar

The bar had an icon that opened **Details**. The owner removed it: **More** has the same
action, and the bar takes less of the page.

### Icons in a narrow panel

The names of the three tabs need 312 pixels in Portuguese. With icons for the closed tabs, the
panel can have 240 pixels, and the page gets the difference.
