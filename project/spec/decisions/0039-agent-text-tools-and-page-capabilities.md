# 0039: Agents can send small text files, and pages can use more capabilities

**Status:** Accepted
**Date:** December 26, 2026

Revises PUB-002, MCP-006, MCP-007, EDT-003, and SCP-003. Replaces the limits of
decision 0038 on write rates, live updates, and file uploads. Recorded as
AGT-001 through AGT-008 and RTM-008 through RTM-021. The contracts are in the
[agent tools spec](../agent-tools-spec.md) and the
[page capabilities spec](../artifact-runtime-capabilities-spec.md).

## Decision

1. Two MCP tools accept file text: `artifact_publish_text` and
   `artifact_edit_text`. Each call has a limit of 1 MiB. Each other tool keeps
   the earlier rule. No tool accepts base64 file contents, a client path, or a
   source URL.
2. The document store gets queries, batches, path rules, rate limits, and live
   updates.
3. Version 2 of the runtime declaration has a `capabilities` field. A page can
   use only the capabilities that its declaration names and that the person
   accepted.
4. Review does the work of each capability. The page gets a result and no
   browser permission, credential, or address of an application route.

## Why

The rule against inline content protects memory limits and prevents invented
files. For a page of a few kilobytes, it also requires an environment that can
send HTTP requests. An agent without such an environment cannot publish. The
limit of 1 MiB keeps the first purpose. The names of the two tools and their
descriptions keep the second one: an agent must not replace a real file with
text that it writes from memory.

A page that keeps documents also needs to show who wrote them, accept a file,
and show the changes of other people. Decision 0038 left these functions out of
its first version.

We did not adopt these alternatives:

- **Inline content in `artifact_create_upload`.** One tool would then have two
  transports with different limits.
- **Base64 file contents.** They need a third more bytes and pass through the
  model context. The upload plan stays the way for binary files.
- **Browser permissions for the page.** Chromium 159 refuses the camera and the
  microphone in the opaque frame of Review with `Invalid security origin`. It
  refuses them also when each frame delegates the permission. A frame with a
  real origin would weaken SEC-001.
- **WebSockets, server-sent events, or a message broker.** Decision 0021 uses
  long polls. One database read of the revision counter gives the same result
  on SQLite, Postgres, and D1, with one or several replicas.
- **A separate access list for folders or documents.** SCP-008 allows no reader
  list for a project or an artifact.

## Recorded decisions

### Version 1 of the declaration does not change

A version 1 declaration keeps its meaning and its hash. An upgrade of the
server then asks no person for a new answer.

### Some actions need a confirmation each time

Consent covers the declaration, not the code. A later version can come from
another member. The server or Review therefore asks the person before each
action that leaves the page's own data: a saved file, a recording, a comment, a
new version, and a message to an agent.

### The email address has its own answer

A person can accept the declaration and refuse the email address. The page then
works without the address.

### A page finds only people who accepted its declaration

The member list is for administrators. A page that could search it would give
the list to each member. A person who accepted the same declaration has already
agreed to show a name to that page.

### A watch does not consume comments

A dispatch from a person removes the threads from the normal views. A watch has
no person who made that choice, so its threads stay open and visible.

### Presence and events are temporary

They pass through the database, because several replicas have no other common
channel. The rows expire after 60 seconds or less. Backups and recovery checks
exclude them.

## Security model

- Text from a page, a file, or a visitor can contain instructions for an agent.
  Each MCP result that contains such text has a notice.
- A page cannot read comments. It can propose a comment, and the person sees
  its text before Review stores it.
- A page that reads the files of another artifact uses the access of the
  person. The consent request names each artifact that the person can read.
- An uploaded SVG file with a script, an event attribute, or an external
  reference is refused. The server does not repair a file.

## Limits

- The installation stores no photo of a person. A page cannot show one.
- A page gets a photo or a recording from the camera or the microphone. It gets
  no live stream.
- An event arrives after about one second. The channel is not suitable for a
  game or for a pointer that moves with a hand.
- The blob store has no deletion. Deletion of an uploaded file ends all access
  to it, but its bytes stay in the store, as the bytes of versions do.
- The quota for the complete installation can be exceeded by the writes that
  run at the same time.
- Model calls, connectors, transcription by a service, and installation as an
  application are outside this decision. Decisions 0040 to 0044 cover them.
