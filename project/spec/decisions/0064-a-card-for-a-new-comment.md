# 0064: A new comment in full screen has a card

**Status:** Accepted
**Date:** December 29, 2026

Adds ADM-021 and changes one rule of [decision 0059](./0059-the-page-fills-the-window.md).
The contract is in the
[administration spec](../single-application-administration-spec.md#a-new-comment-in-full-screen).

## Decision

1. On a window wider than 68 rem, a new comment in full screen opens a small card over
   the page. It does not open the list or the panel, and the page keeps its size.
2. The card goes beside the selected part of the page. A comment on the complete version
   has its card above the bar.
3. The card has only what a new comment needs: the targets, the text, and the buttons.
4. The number of comments in the bar still opens the frame, because the person asks for
   the discussion. [Decision 0066](./0066-small-cards-for-existing-comments.md) replaces
   this rule.

## Why

Decision 0059 opened the frame for each comment. The list and the panel then covered
about half of the window, and the page got a new width, so the text that the person
selected moved. The person wanted to write one sentence about one place.

## Recorded decisions

### The place comes from the page

The viewer in the isolated frame already reports the box of a selection and reports it
again after a scroll. The review frame sends this box to Review. The page can send a false
box, so the box only moves the card, and Review keeps the card inside the window and
above the bar. The box is not stored.

After a change of the window size, the last box is not valid. The card goes above the bar
until the page reports a new box.

### Narrow screens keep the sheet

On a screen of 68 rem or less, the sheet at the bottom already shows only the new comment,
and it stays above an on-screen keyboard. A card beside the text would cover the text.

### One editor

The list of comments in full screen shows no editor while the card has it, so two fields
never change the same draft. The sheet and the panel continue with the draft of the card
when the person rotates a tablet or leaves full screen.
