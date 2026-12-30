# 0071: Deletion of data

**Status:** Accepted and implemented
**Date:** December 30, 2026

Adds OPS-013, WSP-010, and WSP-011. Amends ART-007, PUB-009, OPS-006, and OPS-007, and
[decision 0062](./0062-workspaces-roles-and-closed-projects.md).

[Decision 0076](./0076-open-and-commercial-parts.md) moved the parts for many workspaces to another
repository, with their requirements: WSP-001 through WSP-007 and WSP-009 through WSP-012.

## Context

The deletion of an artifact stopped each access to it, but the database kept the records and the
storage kept the files without a time limit. A workspace that the operator removed also kept all
its data, and no person could delete an account. A service that is open to the public must be able
to delete what a person gave to it.

## Decision

### Deleted artifacts and their files

- The background cleanup removes an artifact 30 days after its deletion: each record in the
  database, and each file that no other record names.
- `ARTIFACT_SERVER_DELETED_DATA_RETENTION_DAYS` changes the time, from 0 to 3,650 days. The value
  `forever` keeps the data as before. A blank value is an error and not an immediate removal.
- An installation that gets this version counts the time from its first cleanup. No artifact
  that a person deleted before the update goes at the first start.
- The database follows the references to each file with triggers. When the last reference goes,
  the file enters a list of files to remove. This also covers an uploaded file of a page that a
  person deletes, so its bytes go at the next cleanup.
- A process claims a file before it removes the bytes. While a claim is active, a publication of
  the same bytes waits. After a removal, the database refuses a record of these bytes until a
  writer stores them again. So a record never names a file that the server removed.
- A claim of a process that stopped ends after ten minutes, and another process continues.
- An artifact with a Git copy waits until the Git work deletes the copy.
- The cleanup also removes the staged copies of a finished publication after their expiry.

### A workspace

- An owner deletes a workspace at the account host, on the page **Delete workspace**. The owner
  writes the address name to confirm. The workspace closes at once.
- During the retention time, the operator can use `workspace restore`. The owner cannot, because
  a closed workspace has no members page and no session.
- After this time, the cleanup deletes each row of the workspace, then each object below its
  prefix in the storage, and then its row in the catalog. The name is free again.
- The deletion waits a minimum of ten minutes, because another process can still serve the
  workspace for some seconds. The status `deleting` has no way back. A deletion that stops
  continues at the next cleanup.
- The code reads the tables and their references from the database. A new table with an
  `installation_id` needs no change here.
- The operator has `workspace delete <name> --confirm <name>`, which does not wait for the
  retention time.

### A person

- A person deletes the account on the page **Delete account** of the account host and writes the
  email to confirm. One transaction changes the account and each workspace.
- These records go: the account, the logins, the sessions, the memberships, the keys and the
  agents of the person, the invitations that name the person, the private artifacts, the personal documents of
  pages, the visits, the pins, and the mentions.
- The other artifacts stay in the workspace, because other people use them. Their public links close.
- Comments and replies stay with the author name "Deleted person". Shared documents and uploaded
  files stay with the random ID of the member, which no record connects to a person.
- The email of a visitor in a report about a public page goes also.
- The only owner of an active workspace cannot delete the account. The page names the workspaces.
  The person transfers the role or deletes the workspace first. Two owners cannot leave at the
  same time, because each deletion locks the member rules of the workspace.
- The operator has `workspace delete-account <email> --confirm <email>` with the same rules.

## Consequences

- The database gets the table `blob_removals` and triggers on each table that names a file.
- The role of the server at the object store needs the permissions to list and to delete objects.
- The deletion does not change backups, old object versions, or soft-deleted objects of the
  provider. Their own rules decide when they go.
- An online backup must keep the removed files as long as the database backup, or the operator
  stops the application during the backup, as the supported procedure says.
- The text of a comment or of a shared page can contain personal data. The server cannot find it.
- A process can accept a key or a session of a deleted person for 30 seconds if another process did
  the deletion. The process that did it stops at once.
- A standalone installation has no page to delete a person. An admin deactivates the member.

## Rejected alternatives

### A periodic scan of the storage

A scan compares all objects with all records. It is slow for a large installation, and a file of a
publication in progress looks like a file without a record.

### Delete all artifacts of the person

A report of a team would disappear because its author left. A person who wants this deletes the
artifacts first.

### An immediate deletion of the workspace

An error of one owner would delete the work of all members, with no way back.
