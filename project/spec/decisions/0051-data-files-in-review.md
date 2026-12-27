# 0051: Data files are text for an agent and a table in Review

**Status:** Accepted
**Date:** December 27, 2026

Adds PRV-007 and RTM-036, and narrows the SCP-002 exclusion. The contracts are in
[Image and video previews](../media-preview-spec.md#31-data-files) and in the
[runtime capabilities spec](../artifact-runtime-capabilities-spec.md#uploaded-files).

## Decision

1. The name of an uploaded data file gives its type when the declared type is
   missing or not reliable.
2. Review shows a CSV or TSV file of a version as a table, and a JSON file as its
   original text.
3. The browser does the work. The server converts nothing.

## Why

The server already accepted each type of file. But an agent got many data files as
base64, because the browser of the person did not know the type. Review showed
"Preview not supported" for each data file of a version.

## Recorded decisions

### The name gives only types that cannot run code

A name such as `page.html` could otherwise turn a download into a page. The list has
only data and plain text. Each other file keeps its declared type.

### The declared type decides the preview

An uploaded file and a file of a version have different rules. A tool of the
publisher gives the type of a version file, and Review never guesses it (PRV-005).
The CLI now gives `.tsv`, `.jsonl`, `.ndjson`, and `.geojson` their types.

### Review does not format JSON

A JSON parser changes `12345678901234567890` to another number. A reviewer must see
the value that the file has.

### A text that is not UTF-8 is readable, and the server does not guess

Excel in Brazil writes Windows-1252 with semicolons. Review can show such a file
with a notice. `file_read` returns its bytes, because a wrong guess would give an
agent incorrect data without a sign of it.

### One file can have 32 MiB

Claude accepts 32 MiB for one file of an artifact, and this server accepted 20 MiB.
The standard limit is now 32 MiB. Cloudflare keeps 20 MiB, because the server holds a
complete file in memory during the check, and a Worker has 128 MB for all requests.
