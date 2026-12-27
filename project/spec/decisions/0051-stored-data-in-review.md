# 0051: The owner sees and changes the stored data in Review

**Status:** Accepted
**Date:** December 27, 2026

Adds RTM-036. Extends [decision 0038](./0038-artifact-runtime-data.md). The contract is
in the [runtime spec](../artifact-runtime-spec.md#stored-data-in-review).

## Decision

1. **Details** has a section **Page data** when the page keeps shared documents. It
   opens a table for the owner and the administrators.
2. The person can download one collection as CSV or JSON.
3. The person can change the fields of a document and delete a document. Each change
   and each deletion has a confirmation.
4. New routes under `/stored-data` serve this table. They do not require an answer to
   the question of the page.

## Why

Before this decision, only the page itself, an agent, or the API showed the stored
data. An owner without an agent could not read the answers of a form or export them.

## Recorded decisions

### The access levels do not change

The table gives an owner no new access. The server already let an owner read and delete
each shared document. In a collection with `write` `author`, only the author changes a
document, because the question of the page tells each person this rule. The owner can
delete such a document.

### Personal data stays closed

Decision 0038 gives no person the personal documents of another person. The routes
select only the shared area, and the table states that personal data is not there.

### No answer to the question of the page

The answer of a person permits a page to act as this person. No page uses the new
routes, so an answer has no effect there. An owner who refuses the page can still read
its data. The routes are separate from the routes of the page, so Review cannot send a
request of a page to them by a wrong parameter.

### Names only with the `profile` capability

Without this capability, the question tells the person that the page does not get the
name. The table then shows "Person 1" and not a name. The visitor ID is in the files.

### A change needs the revision

Each change states the revision that the table shows. A change of another person then
gives a conflict, and no newer value is lost.

### Text in a CSV file

A spreadsheet runs a text that starts with `=`, `+`, `-`, or `@` as a formula, and a
visitor can write such a text. The CSV file adds an apostrophe before it. The JSON file
has the exact values.
