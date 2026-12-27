# 0047: The generator of a page has a private area

**Status:** Accepted
**Date:** December 27, 2026

Adds AGT-016 and AGT-017. The contract is in the
[agent tools spec](../agent-tools-spec.md#generator-of-a-page).

## Decision

1. The script that creates a page, its data, and its images are in a private area
   of the artifact. They are not files of a version.
2. Only a caller that can publish a version of the artifact reads them.
3. The server checks each file before it stores one. It refuses known secrets,
   other file types, and files that are too large.
4. The server shows who saved each file and its fingerprint. It never runs a file.

## Why

An agent that has the script can create the page again with new data. An agent that
has only the page must write the script again.

A script beside the page was the first option, and it still works. But a public
link then gives the script to each visitor. A script often contains names of
folders, addresses of internal systems, or a key that somebody forgot. Before this
change, the server accepted a script with an access key and gave no warning.

## Recorded decisions

### A later version uses the generator without a copy

The record belongs to the version for which somebody saved it. A read finds the
latest record at or before the requested version. The publication of a version thus
does not change, and an old version keeps the generator that was correct for it.
`savedForThisVersion` says when the page can be newer than the generator.

### The right to edit is the right to read

A new access setting for the generator would be one more setting for the owner to
understand. A person who can publish a version can already replace the page. On a
shared server, this includes each member, unless the artifact is `restricted`.

### A secret stops the save, and a private path does not

A key of a known form is almost never correct in a script. A path such as
`/Users/ana` is often only not useful on another computer. A refusal for it would
make agents remove the check from their work. The save returns a warning.

### The checks do not prove that a script is safe

A pattern finds a key of a known form. It does not find what a script does. For this
reason, the tools show the author, and they tell the agent to read the file before it
runs it. The agent asks the user first when another account saved a file.

### The author belongs to a file

A save can keep files of another person. One author for the complete generator would
then hide that person. A file with the same path and the same bytes also keeps its
first author.

### Images come from an upload

An image goes through `artifact_create_upload`, because MCP accepts no base64. The
server checks the first bytes of an image. It does not read its metadata.
