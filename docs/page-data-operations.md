# Operate page data

A published page can store JSON documents in the metadata database. No artifact has documents by default. The owner of an artifact, or an administrator, enables them with a declaration. See [Page data](./page-data.md) for the page itself.

## Know who can read the documents

| Documents | Who can read them through the server |
| --- | --- |
| Shared collection with `read` `public` | Everyone who can open the artifact. With a public link, this includes people without an account. |
| Shared collection with `read` `member` | Each signed-in person, and each API key with `artifact:read`, that can open the artifact |
| Shared collection with `read` `manager` | The owner and the administrators |
| Personal documents | Only the person who wrote them |
| Uploaded files | The same people as a shared collection with the `read` level of `files` |

A person who can read the database or a backup can read every document. The server does not encrypt documents itself.

Review asks each person before a page uses the data. A page receives a random visitor ID and no account ID. It receives names only if the declaration has the `profile` capability, and the email address of a person only if that person accepted a separate question. An owner who knows who voted when can still guess the person behind a visitor ID.

## See, download, and change the data

The owner and the administrators can use the shared documents in Review:

1. Open the artifact, select **Details** in **More**, and open the **Data** tab. The tab appears only if the page keeps shared documents. It shows the first documents of each list.
2. Select **See data** for the complete table.
3. Select a list if the page has more than one.

| Goal | Action |
| --- | --- |
| Use the data in a spreadsheet | Select **Download spreadsheet (CSV)**. The file has one column for each field, and an apostrophe before a text that a spreadsheet can run as a formula. |
| Keep the exact values | Select **Download JSON**. |
| Correct a record | Select **Edit**, change the fields, select **Continue**, and confirm with **Save**. |
| Delete a record | Select **Delete**, and confirm. You cannot undo this. |

- In a collection with `write` `author`, only the author can change a record. You can delete it.
- The table shows a name only if the declaration has the `profile` capability and both people allowed the page. Without a name, it shows **Person 1**, **Person 2**, and so on. The files have the visitor ID.
- Personal documents and uploaded files are not in the table.
- An archived project permits only the table and the files.

## Allow the public viewer through a proxy

A person without an account opens `/artifacts/:artifactId`, which redirects to `/view/:artifactId` if the artifact has a declaration that a page can use. If your reverse proxy requires a sign-in, allow these paths without one:

- `/artifacts/*`, `/review/art_*`, and `/view/*`
- `/api/v1/public/*`
- `/assets/*` and `/favicon.svg`
- each host of the content domain

Do not allow another path below `/api`. If the installation must have no public data, do not allow these paths, and make each public link private in **Settings > Public links**. The server has no installation-wide switch for public links yet.

## Allow requests that wait

A page that watches its documents or shows its [people](./page-data.md#people-who-have-the-page-open) keeps one request to `/api/v1/artifacts/:artifactId/data/changes` open in each visible browser tab. The server answers after at most 25 seconds. If your reverse proxy ends a request earlier, set its read timeout to 30 seconds or more. Otherwise Review shows the changes later.

While a request waits, the server reads one row of the metadata database each second. On Cloudflare, each read is a D1 query, so many open pages increase the use of D1. A page that shows its people reads two more rows or lists each second, and writes one row every 10 seconds. The public viewer does not wait. It sends one short request every 10 seconds.

## Set and watch the limits

[Limit artifact documents and files](./deployment.md#limit-artifact-documents-and-files) lists the variables. The limits for documents and for uploaded files apply to each artifact. One more limit applies to the documents of all artifacts together. A person or a service key can also make a limited number of writes per minute in each artifact. One person can still use the full quota of an artifact that lets them write.

`GET /api/v1/artifacts/:artifactId/runtime` returns the current use and the limits in `usage`. MCP `artifact_get` returns the same values. A write above a size limit fails with `DATA_QUOTA_EXCEEDED` and changes nothing. `usage` has no values for uploaded files. MCP `file_list` returns each file with its size. No route returns the use of the installation. In the metadata database, it is the sum of `document_bytes` in the table `artifact_runtime`.

A write above the rate fails with `DATA_RATE_LIMITED` until the next minute starts. The answer has HTTP 429 and a `Retry-After` header.

## Back up and restore

The documents, the declarations, the visitor IDs, and the answers of each person are in the metadata database. The records of uploaded files are there too, and their bytes are in the blob storage with the files of the versions. The [backup procedure](./deployment.md#back-up-the-installation) of the installation includes them. It needs no other step. The integrity check also reads the bytes of each uploaded file.

A restore returns each document to the time of the backup. Votes and notes after that time are lost. A new artifact version does not store a copy of the documents, so a version restore does not change them.

The questions that pages send to agents, and their answers, are also in the metadata database and in its backup. The server deletes a question 24 hours after its end, at the next use of the questions.

The people who have a page open and the events between pages are temporary rows. They expire after 30 and 60 seconds, and the next use of presence deletes them. The recovery checks ignore them.

## Delete documents

| Goal | Action |
| --- | --- |
| Delete one shared document | The owner or an administrator uses **Page data** in Review, MCP `data_delete`, a `delete` write of `data_batch`, or `DELETE /api/v1/artifacts/:artifactId/data/shared/:collection/:documentId`. The action history records the deletion if another person wrote the document. |
| Delete a personal document | Only the person who wrote it can delete it. |
| Delete one uploaded file | The owner or an administrator uses MCP `file_delete`, or `DELETE /api/v1/artifacts/:artifactId/files/:fileId`. The person who uploaded the file can also delete it. The action history does not record it. |
| Delete all documents of one artifact | Delete the artifact. This also deletes its uploaded files, its declaration, its visitor IDs, and the answers of each person. |
| Stop the use of the data, but keep it | Set the declaration to `null`. The stored documents continue to count against the quota. |

After a deletion, no address returns the uploaded file. The next cleanup removes its bytes from the blob storage if no other file has the same content. The data of a deleted artifact goes [after 30 days](./deployment.md#set-the-time-to-keep-deleted-data). A person who can read a backup can still read them.

In the workspace service, a person who [deletes the account](./workspace-service.md#delete-data) also deletes their personal documents. A standalone installation has no action that deletes all documents of one person. An administrator who must do this deletes the artifacts that contain them, or asks the person to delete their personal documents before their access ends.

## Upgrade

The migrations add empty tables and columns, so existing artifacts need no change. Make a backup before the upgrade. Do not start an earlier release on the upgraded database. To go back, restore the backup.
