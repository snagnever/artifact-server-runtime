# 0082: The first steps offer an AI connection and an example

**Status:** Accepted
**Date:** December 31, 2026

Adds ADM-053. Extends [decision 0081](./0081-connected-ai-apps.md). The contract is in the
[administration spec](../single-application-administration-spec.md#first-steps).

## Decision

1. The page `/review/start` has two calls: connect an AI, or see an example artifact. It
   opens in place of an empty library when the person never connected an AI.
2. The example is a usual artifact of the person. The first click publishes it, and only
   the person can see it.
3. The library has a call to connect an AI until the person connects one or closes the
   call. **First steps** is always in the library and in **Help**.
4. A dialog compares Artifact Lib with Claude Artifacts.
5. A page can open the two dialogs with `interface.open("connect")` and
   `interface.open("compare")`.

## Why

A new person saw the text "No artifacts yet" and no next step. The person had to find the
connection in Settings, and could not see what an artifact does before the connection
worked.

## Recorded decisions

### A click makes the example, and not the server

The server could make one example for each new account. Most installations have accounts
that never need it, and an administrator would see artifacts that nobody made. A click
also gives the example the language of the person.

### The example uses the usual rules

It is published with the upload API, it has the usual question about saved data, and the
person can change, share, or delete it. The tag `artifact-lib-example` finds it again. If
the person deletes the example or its tag, the next click makes a new one.

### The page shows its items before the permission

The bag of the example is visible at once. The page writes the items after the person
permits the saved data, so that an AI can read the complete bag.

### The demonstrations write nothing

The example shows what a second person and a second AI do. These are simulations. The page
says so, writes nothing, and has a button that undoes them.

### The comparison has only differences that the documentation confirms

Claude Artifacts also keeps data, updates a page live, and accepts comments. The dialog
says this, and it gives its source and the date. The date needs a new check when Claude
Artifacts changes.

### A mention does not start an AI

An AI reads a mention when it uses the server again. The example therefore tells the
person to ask the AI for an answer.
