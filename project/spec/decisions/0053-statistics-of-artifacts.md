# 0053: Statistics of artifacts

**Status:** Accepted
**Date:** December 27, 2026

Adds ADM-012 and ADM-013. The contract is in the
[administration spec](../single-application-administration-spec.md#statistics).

## Decision

1. The server counts the views, the people, and the reuses of each artifact, with the
   rules that Claude documents for its organizations.
2. The owner sees the numbers and the names of the people in **Details**. An
   administrator can hide the names for the complete server.
3. An administrator sees the numbers of all used artifacts in **Settings**, without
   names, and can download them as CSV.
4. The server also counts the views of the public link, as a separate number. Claude
   leaves the public out of its counts.

## Why

The server had no number for one artifact. The metrics of
[decision 0008](0008-effect-observability.md) count requests by route, and keep
the ID of an artifact out.

## Recorded decisions

### A separate number for the public link

A server with one person has no other member, so the counts of Claude are always zero
there. The public link is the usual way to share from such a server. The number stays
separate, because it counts visits and cannot count people.

### No data about a public visitor

The server stores only a total for the public link: no address, cookie, browser name, or
time. Therefore one person who opens the link five times gives five views.

### Totals, not a history

For a member, the server stores one row for each artifact: the number of views and the
last time. It does not store each visit. A daily graph is not possible with this data.
Claude does not document one.

### The person knows

A person who opens an artifact of another owner reads in **Details** that the owner can
see it. The sentence is absent when an administrator hides the names. Hidden names are
still stored, because the number of people needs them. If an administrator shows the
names again, the owner also sees the visits from the hidden period.

### The agent of the owner

An artifact that an agent publishes with the local API token has the owner
**Local agent**. Only the person who owns the server has this token. The visits of this
person are thus visits of the owner, and do not count.

### Separate from telemetry

The numbers are product data in the database of the installation. They do not go to the
logs, the metrics, or another service. The rule of decision 0008 does not change.

## Limits

- A person with a session who opens the public link outside Review counts as a public
  view.
- A direct address of the content host does not count.
- A program that acts as a browser counts as a public view.
- If an artifact gets a new owner, the earlier visits of this person do not count.
- The catalog has no order by the number of views.
