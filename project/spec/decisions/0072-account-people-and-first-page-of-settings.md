# 0072: The account in use, the people to ask, and the first page of Settings

**Status:** Accepted
**Date:** December 30, 2026

Adds ADM-040 to ADM-045 and changes point 1 of
[decision 0050](./0050-connect-your-ai-by-app.md). The contract is in the
[administration spec](../single-application-administration-spec.md#the-account-and-the-person-without-access).

## Decision

1. `/review/settings` shows **Overview**, with the account and each section.
   **Connect your AI** stays at `/review/settings/mcp`.
2. Each member can read the names and the emails of the active owners and admins.
3. The header shows the account in use, and the name of the workspace also to a person
   with one workspace.
4. A person without a session reads why the page is closed and whom to ask.
5. **Artifact Lib** is the only name of the product in the interface.

## Why

In the usability tests of December 30, 2026, a visitor with a link and without access
read "Sign in required" and thought that the page could be a fraud. A member did not
find who could invite a colleague. A person with two accounts could not see which one
was in use. The gear opened **Connect your AI**, which nobody looked for there.

## Recorded decisions

### The screen of a link does not tell if the page exists

The screen can say more only with a read that has no login. Such a read tells a stranger
which links are valid. The screen thus has the same text for each link. It shows the
address of the server, so the person can compare it with the one they expect.

### Members see the owners and admins, not all the people

A member needs one person who can help. The complete list has the email of each person,
and the server continues to give it only to an administrator. The new list needs a login
of a person. A key gets nothing, because an agent invites nobody.

### Two new reads in place of new fields in the session

`GET /api/v1/session` also answers to keys, and it says nothing about other people. The
account and the owners have their own routes. `/api/v1/account` stays free: it is a name
of the workspace service, and a standalone server answers `404` to it.

### "Has not signed in yet" needs no migration

A person who signed in has a row in `external_identities` or in `application_sessions`.
The list of people reads both. The status in the database stays `active`, because the
person can enter; only the word in the interface changes.

### The interface translates the first project, and the database does not

The server creates the first project before a person chooses a language. The stored name
is part of the API and of the texts of the agents. The interface translates it only for
the project `prj_default` and only while its name is the original one.
