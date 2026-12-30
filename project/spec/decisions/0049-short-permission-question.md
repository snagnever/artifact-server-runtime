# 0049: The question of a page is short, and its details are one step away

**Status:** Accepted
**Date:** December 27, 2026

Adds ADM-010. Extends [decision 0048](./0048-technical-items-in-advanced.md). The
contract is in the
[administration spec](../single-application-administration-spec.md#plain-words).

## Decision

1. The question of a page has one line for each permission. **See details** shows the
   complete rules.
2. All collections together have one line. It names the widest group of people who can
   read one of them.
3. **Details** shows only the answer of the person. **See and change** shows the
   complete rules and the buttons.
4. **Make current** has the name **Use this version**. The account of the local API
   token has the name **Local agent**.
5. The control that sends one comment is in the options of the comment.

## Why

The question had a title and two or three sentences for each permission. A page with
six permissions filled half of the screen, and a person who does not read the question
gives an answer without knowledge of it.

## Recorded decisions

### A short line keeps each fact that can change the answer

The short question states each permission, and it states who else can read the data,
that the browser can send speech to its vendor, and that other people can read what a
page stores from other artifacts. The details add the name and the rules of each
collection, and how each confirmation works. No permission is only in the details.

### An icon for each permission

Each permission has one icon, and the details use the same one. The icon helps a person
find a line, and it does not replace the words: a screen reader reads only the line.

### The widest group, not the list of collections

The name of a collection comes from the author of the page, and it can be a technical
word. The person needs to know who can read the data. When the collections have
different readers, the line says that the widest group can read some of the data.

### Local agent, not "Your agent"

[Decision 0077](./0077-results-of-the-usability-test.md) changes the name to **AI agent of
this server**.

An installation has one local API token, and each person who opens the activity sees
the same name. "Your agent" is not correct for a second person.

### Use this version, not "Go back"

The same control also returns from an old version to a newer one.
