# 0073: Comments after the usability test

**Status:** Accepted
**Date:** December 30, 2026

Adds CMT-026 to CMT-030, changes the number of ART-011, and widens the exception of
SCP-003. The contract is in the
[artifact comments spec](../artifact-comments-spec.md#choose-the-passage-of-a-comment).

## Decision

1. A person can choose the passage of a comment with the keyboard only.
2. Comment mode says over the page what to do next.
3. A reply gives the author of the comment a notice in the list of mentions.
4. The author of a mention reads who gets a notice.
5. The list of artifacts counts open comments, as the bar does.
6. A comment shows when the person wrote it.

## Why

In the usability test, nobody could comment on a passage without a pointer. One
participant asked a question and never learned about the answer. The list and the bar
showed different numbers for the same page, and the time of a comment changed when
another person replied.

## Recorded decisions

### Tab stops at each passage, and not only at the links

In Comment mode, a click on a link comments on it and does not open it. The keyboard
now has the same rule. A person who wants the links presses Escape.

### The focus goes to the passage

The passage gets the focus of the browser, so a screen reader reads its text. The
script adds a `tabindex` to a passage that cannot have the focus, and removes it later.

### A notice of a reply is a mention without a name

The table of mentions has one row for a comment and a member. A reply adds the row of
the author of the thread with an empty name. A real mention of the author uses the same
row, so there is never a second notice. The deletion of a comment, of a person, and of
a workspace already includes this table, and no migration is necessary.

### Only the author of the thread gets the notice

Another person in the conversation gets a notice only from a mention. A notice for
each participant of a long conversation would hide the ones that need an answer.

### Older replies give no notice

The server stores the notice together with the reply. A reply from before the update
gives none, so the update does not fill the lists with old conversations.

### The filter for comments still counts all of them

A person who looks for a discussion can look for a resolved one. The number and the
order by comments use the open ones, because they show what still needs work.
