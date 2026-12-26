# 0038: Pages can use a shared document store

**Status:** Accepted
**Date:** December 26, 2026

Narrows the database exclusion in SCP-001. Artifact Server still does not
create a database for an artifact and still does not run artifact code on the
server. Recorded as RTM-001 through RTM-007. The contract is in the
[artifact runtime spec](../artifact-runtime-spec.md). Decision 0039 replaces
the limits on write rates, live updates, and file uploads.

## Decision

Artifact Server has one document store for all artifacts. A published page can
read and write JSON documents in it when the artifact has a **runtime
declaration**. The declaration names the shared collections, the access level
of each collection, and whether each person has a personal area.

The page never calls the server. It sends requests over a `MessagePort` to
Review, and Review calls the application API with the session of the person who
opened the page. Agents use MCP tools that call the same application service.

An artifact without a declaration behaves as it does today.

## Why

A page such as a poll, a checklist, or a tracker needs to keep what people
enter. Today that page needs an external server, and Review blocks connections
to external servers. The author must then publish the page somewhere else.

We did not adopt these alternatives:

- **One database for each artifact.** It needs provisioning, migration, and
  backup for each artifact. SCP-001 continues to exclude it.
- **A data API on the content origin.** AUTH-013 keeps version origins
  read-only. A page there would also need a credential.
- **A script added to the HTML by the server.** Version bytes are immutable.
  The page includes the script with a `script` element.
- **Consent kept in browser storage.** The server could not enforce it.

## Recorded decisions

### The term is "runtime declaration"

"Manifest" already means the file list of a version. The two terms stay
separate.

### The declaration belongs to the artifact, not a version

Decision 0037 uses the same rule for the Review mode. The declaration survives
new versions and restores. A change creates no version and changes no stored
bytes. Only the artifact's owner, an administrator, or a service principal with
`artifact:manage:any` can change it. This rule is narrower than AUTH-008,
because the declaration decides who can read what other people enter.

### The server stores and checks consent

Each person accepts the declaration before the page can use data. The server
stores the acceptance with the hash of the declaration. A changed declaration
needs a new acceptance. Consent covers the declaration, not the code. Another
member can publish a version that uses the same declaration differently.

### Personal data has its own scope

Documents carry a scope column and an owner column. A path prefix does not
separate personal data from shared data. No API or MCP tool returns one
person's personal documents to another principal. This rule includes the
artifact's owner and administrators. A person who operates the server can still
read the database.

### Revisions come from one counter for each artifact

The counter only increases, so a deleted and recreated document never repeats a
revision. An agent must send the revision that it read. A late retry then fails
with a conflict and does not replace newer work.

MCP-008 asks a mutation of an existing artifact for the current version ID. A
document write does not change the artifact or a version. `artifact_set_runtime`
sends the current version ID. The document tools send the document revision.

### The database enforces the quota

Triggers update the counters, and a `CHECK` constraint refuses an excess in the
same transaction. Several replicas then cannot exceed the quota together.

### Ordinary document writes create no action record

A poll with many votes would fill the artifact's action history. Each document
stores its author and its last writer. A declaration change records
`change_runtime`. The deletion of another person's document records
`delete_runtime_document`.

## Security model

- The page is untrusted code (SEC-001). It receives document data and a random
  visitor ID. It does not receive an account ID, a name, an email address, a
  session, a CSRF token, or an API key.
- The page does not name an artifact. Review uses the artifact that it opened.
- Review runs the preview in an opaque origin, so the message origin is
  `"null"`. The bridge checks the source window.
- Restricted artifacts keep the VIS-002 gate. A caller without access gets the
  answer for an unknown artifact.
- Document text comes from visitors. MCP results mark it as visitor content,
  not as instructions.
- Review limits image, font, and media sources for an artifact with a
  declaration. Without this limit, a page can send shared data in an image URL.
  The limit does not close every outbound channel. Navigation is one example.

## Limits

- There is no limit on writes per minute and no total quota per installation.
- One person can use the full quota of an artifact.
- There is no live update. A page reads again to see changes.
- Raw version URLs have no bridge. Anonymous reads wait for the public viewer
  in RTM-007.
- File uploads, connectors, and model calls from a page are outside this
  decision.
