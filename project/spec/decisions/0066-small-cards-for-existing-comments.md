# 0066: Existing comments in full screen have small cards

**Status:** Accepted
**Date:** December 29, 2026

Adds ADM-022 and replaces rule 4 of [decision 0064](./0064-a-card-for-a-new-comment.md).
The contract is in the
[administration spec](../single-application-administration-spec.md#existing-comments-in-full-screen).

## Decision

1. On a window wider than 68 rem, a click on the mark of a comment in full screen opens a
   card beside the mark, with the comment, its replies, **Reply**, and **Resolve**.
2. The number of comments in the bar opens a small list of the open comments above the
   bar. A row goes to the place of its comment and opens its card.
3. The panel stays one click away: the list has a button that opens it. The panel keeps
   the filter, the resolved and sent comments, and the send to an agent.
4. Only one card is open at a time, for a new comment, an existing comment, or the list.

## Why

Decision 0064 gave a card to a new comment, but a click on a mark still opened the list
of artifacts and the complete panel, and the page got a new width. A person who reads one
comment beside the text needs only that comment.

## Recorded decisions

### The place of a mark comes from the page

The viewer in the isolated frame draws the marks and reports only a click on them. A
script of Review in the page reads the place of one mark, and reports it again when the
viewer moves the mark. The page can send a false place, so the place only moves the card,
and Review keeps the card inside the window and above the bar. The place is not stored.

The script reads two names that the viewer does not document: the button of a mark and
its list of near marks. If a new version of the viewer changes them, the card opens above
the bar, and ADM-022-B fails.

### A resolved comment stays in its card

The mark of a comment leaves the page when a person resolves it. The card keeps its place
and shows **Reopen**, so an error needs no other screen.

### Narrow screens keep the sheet

On a screen of 68 rem or less, a card beside the mark would cover the text.
