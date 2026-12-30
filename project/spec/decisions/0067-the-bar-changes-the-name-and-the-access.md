# 0067: The bar changes the name and the access

**Status:** Accepted
**Date:** December 29, 2026

Adds ADM-023 and changes the bar of
[decision 0059](./0059-the-page-fills-the-window.md). The contract is in the
[administration spec](../single-application-administration-spec.md#the-name-and-the-access-in-the-bar).

## Decision

1. The icon of the level is a button that opens the choice of who can open the artifact.
2. The name of the artifact is a button that becomes a field.
3. The bar shows the number of open comments only when it is not zero.
4. **More** has no **Page permission**. The answer is only in **Details**.

## Why

The owner asked for these four changes. The bar showed the level and the name, but a
person had to look for the place that changes them. No screen could change the name. A
zero said nothing and used space.

## Recorded decisions

### The icon opens Share

Share already has the choice, the effect of each level, and the save button. A second
control would repeat these rules. Share opens beside the icon, and the choice has the
focus. A level can make an artifact public, so one click never changes it.

### A new name is not an action

The table of actions accepts a fixed list of kinds. Another kind needs a migration in
Postgres and in D1. A chosen icon has the same rule: the last value stays, without an
item in the activity. A later change can add the item.

### The permission question is not a screen to visit

**Page permission** showed the question of the page again. **Details** has the same
answer, the same rules, and the same two buttons, for each person who can open the
artifact. The question itself stays: a page still asks before it uses data or a device.

An installed artifact has no **Details** in its window. **Open in Review** leads there.
The server stores the answer, so it applies to both windows.
