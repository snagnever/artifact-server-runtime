# 0063: Comments and tabs show what changed

**Status:** Accepted
**Date:** December 29, 2026

Adds ADM-020 and continues [decision 0055](./0055-short-motion-in-review.md). The contract
is in the [administration spec](../single-application-administration-spec.md#comments-and-tabs-that-change).

## Decision

1. A comment that leaves the list fades in 120 milliseconds. The other comments slide to
   their new places, and the motion ends 220 milliseconds after the change.
2. A comment that comes to a list with comments fades in at its place.
3. The notice about a resolved comment slides the comments down.
4. The mark of the open tab slides from the last tab in 160 milliseconds.

## Why

A resolved comment disappeared at once and the next comment took its place in the same
frame, so the person could not see which comment left. The notice then moved the
complete list by its height at once.

## Recorded decisions

### One new layout, and then a slide

The list gets its new layout one time. The code reads the places before and after, and
the browser moves each comment between them with `transform`. A comment outside the
visible area does not move. The product already has the library Motion, which can do the
same work, but it calculates each frame in the main thread. These functions are short and
use the animations of the browser.

### The comment that leaves takes no input

It is outside the layout and inert, so a click cannot resolve it a second time. The focus
goes to the next comment at once.

### Another list does not move

A change of the filter, of the version, or a first load shows the list at once, because
the comments of two lists have no common places.

### The mark of the tab is under the names

The mark goes under the names of the tabs, so the names stay readable while it moves. A
tab no longer becomes smaller under the pointer, because the mark is the response to the
click.
