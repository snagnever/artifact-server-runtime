# 0048: Each screen of Review keeps its technical items in Advanced

**Status:** Accepted
**Date:** December 27, 2026

Adds ADM-009. Extends
[decision 0046](./0046-one-address-and-a-simple-share.md), which put the technical
options of **Share** in **Advanced**. The contract is in the
[administration spec](../single-application-administration-spec.md#technical-items-and-repeated-controls).

## Decision

1. **Details**, **History**, and the filter of the catalog have one section with the
   name **Advanced**. It is closed at first, and the browser stores the choice of the
   person.
2. Review shows a control one time in each view. The footer of the preview is removed.
   The controls that had no other place are in a **More** menu in the header.
3. The catalog updates itself, so it has no **Refresh** button.
4. The project picker, the **Files** tab, and the version number in the header show
   only when they give a choice or a warning: more than one project, more than one
   file, a past version.

## Why

A person who is not technical read words such as routing, entry file, and version ID
on the first screen of **Details**. Several controls were on the screen two or three
times: the download, the files, and the versions. No function is removed, because
technical people and administrators use each of them.

## Recorded decisions

### One section on each screen, not one switch for the application

A switch between a simple and a complete interface makes two interfaces to test and to
document, and a person who follows a guide can be in the wrong one. A selection by role
does not work on a local server, where each person is an administrator.

### One stored choice for three screens

A technical person opens **Advanced** one time and finds it open on the other screens.
**Advanced** in **Share** starts closed each time, because a person shares with other
people from there.

### A safety item is never in Advanced

Who can open an artifact, a permission that a page asks for, the notice about a
different version, and the deletion stay visible.

### The reload of comments stays

Comments update every 7 seconds, but that request cannot report a thread that left the
list. **Reload comments** in **More** reads the complete list.

### The catalog reads pages again, and does not listen for events

The server has no event stream for artifacts. A read of the loaded pages every 15
seconds, only while the catalog is visible, needs no new operation. The next version of
the list replaces the current one only if it is different.
