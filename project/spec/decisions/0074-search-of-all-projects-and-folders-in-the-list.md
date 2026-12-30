# 0074: Search of all projects, and folders in the list

**Status:** Accepted
**Date:** December 30, 2026

Adds ADM-036 to ADM-039 and extends the library of
[decision 0059](./0059-the-page-fills-the-window.md). The contract is in the
[administration spec](../single-application-administration-spec.md#the-search-the-folders-and-the-selection).

## Decision

1. A search without a result names the project that it searched. A button continues the
   same search in the other projects of the person.
2. The list shows the folders of the project before its artifacts. A folder opens in the
   list.
3. A person can select more than one artifact in the library and move them to one folder.
   The same step can create the folder.
4. The list shows a name in up to three lines.

## Why

A usability test with four participants on December 30, 2026 found these problems. Each
participant searched in the wrong project and read that no artifact exists. A new folder
was only in the filters, and a person moved three reports one at a time. Three reports had
the same name in the list, because the name stopped before the month.

## Recorded decisions

### The browser asks each project

The server lists the artifacts of one project. The browser sends one request to each other
project, with a maximum of four at the same time, and shows each answer when it arrives. The
access rules do not change, because each request has the rules of a list of one project.
One project that fails does not hide the others.

A list of all projects in the server would need a new query in SQLite, Postgres, and D1,
and a cursor for more than one project. It is better for a person with hundreds of
projects. A later change can add it without a change of the screen.

The wider search starts after a click. Most searches find their artifact in the open
project, and they need no more requests.

### A folder is not an address

An open folder is a filter with a step in the browser history, so Back returns to all
artifacts. The address of a project always shows the complete project. A folder that a
person selects in the filters has no step, as the other filters.

### The selection is only in the library

In the list beside an open artifact, a click changes the page. The library has the space
for the selection and its actions. **Details** still moves the open artifact.

### No call for more than one artifact

The browser moves each artifact with the call that exists. When the server refuses one
move, the others stay moved, and the refused artifact stays selected with its name in a
message. An agent uses `artifact_set_folder` as before.
