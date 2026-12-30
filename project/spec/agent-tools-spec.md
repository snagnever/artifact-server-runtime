# Agent tools for text, files, and the library

**Status:** The [conformance ledger](./conformance.yml) has the status of each requirement.
**Owner:** MCP and publishing
**Companion documents:** [MCP baseline](./artifact-server-mcp-baseline.md), [Artifact runtime data](./artifact-runtime-spec.md), [Conformance ledger](./conformance.yml), [Decision 0039](./decisions/0039-agent-text-tools-and-page-capabilities.md)

## Outcome

An agent publishes a small page in one MCP call, changes a passage of it, and reads its files again. It finds an artifact by name, keeps artifacts in folders, starts from a template, and learns about new comments.

Each tool uses the application service that the browser and HTTP use. Each tool passes the project rules, the authorization rules, and the visibility gate of `VIS-002`. A restricted artifact gives a caller without access the answer for an unknown artifact.

Each tool that changes something requires an idempotency key. A tool that creates a version of an existing artifact also requires `expectedCurrentVersionId`. An exact retry returns the original result with `replayed: true`. A reused key with different input fails.

The server does not write file text, search text, or comment text to a log, a trace, or an action record.

## Publish text

`artifact_publish_text` publishes text files that the agent sends in the call.

| Field | Rule |
| --- | --- |
| `files` | 1 to 50 entries of `{path, text, mediaType}`. `mediaType` is optional. |
| `artifactId` | Optional. Without it, the call creates an artifact. |
| `expectedCurrentVersionId` | Required with `artifactId`, and refused without it. |
| `keepOtherFiles` | Boolean, `true` by default. The new version keeps each file of the current version that the call does not name. |
| `remove` | Up to 50 paths of the current version that the new version does not keep. |
| `name`, `projectId`, `tags`, `reviewMode`, `entryPath`, `routingMode` | The meaning and the limits of `artifact_create_upload`. |
| `runtime` | Optional, and only for a new artifact: the [runtime declaration](./artifact-runtime-spec.md) that the artifact starts with. |
| `idempotencyKey` | Required. |

- The text of all files together has a maximum of 1 MiB in UTF-8. A larger publication uses the upload plan.
- A file has a text media type. The server refuses a binary media type, an unpaired surrogate, and a path that the manifest rules refuse.
- The server stores the UTF-8 bytes of the text without a change.
- The server refuses a base64 value as a replacement for a file. It does not decode text.
- Without `mediaType`, the file extension selects the media type. An unknown extension gives `text/plain; charset=utf-8`. A media type with a charset other than UTF-8 is refused.
- Without `entryPath`, a new version keeps the entry file. A new artifact uses the only file, or `index.html`.
- `remove` names only files of the current version that the call does not publish.
- `name`, `tags`, and `reviewMode` are only for a new artifact. The access setting of a new artifact is `account_required`.
- The result has the fields of `artifact_commit_upload`.

### Publish with a declaration

`runtime` of `artifact_publish_text` and `target.runtime` of `artifact_commit_upload` give a new artifact its declaration (`AGT-019`).

- The version and the declaration are stored in one transaction. A page never opens without its declaration, and a refused declaration publishes nothing.
- The caller needs the right to create an artifact and the right of `artifact_set_runtime`. A key without `artifact:manage:any` can publish only without `runtime`.
- The idempotency input includes the hash of the declaration. A call without `runtime` has the same input as before this option.
- The result has `runtimeDeclared: true`.
- A new version refuses `runtime`, because the declaration belongs to the artifact and not to a version. `artifact_set_runtime` changes it.

The server calculates the size and the SHA-256 fingerprint of each file. It stores the new bytes in the blob store and then commits the version through the same service as an upload. No staged upload exists for the version. A version from text and a version from an upload with the same files have the same manifest digest.

## Keep files in an upload

A new version from an upload has exactly the files of the upload. The target `new_version` of `artifact_commit_upload`, and of the HTTP commit, accepts `keepOtherFiles`. Its default is `false`, because a published directory is a complete result.

- With `keepOtherFiles: true`, the new version keeps each file of `expectedCurrentVersionId` that the upload does not name. It also keeps the entry file and the routing mode of that version. The values of the upload plan have no effect.
- The server does not copy bytes. It uses the stored files again.
- An exact retry returns the original result, also after a later version.
- `artifactserver publish --keep-other-files` sends the option. The command then accepts a directory without `index.html`, and refuses `--entry` and `--routing`.

The CLI gives source code, such as `.py`, `.ts`, `.sh`, `.sql`, `.toml`, and `.yaml`, the media type `text/plain; charset=utf-8`. An agent can then read and edit it as text, and a browser shows it. The CLI gave `application/octet-stream` before this rule. A saved version keeps its media types, so publish such a file again to edit it. Data files follow the same rule: `.tsv` has `text/tab-separated-values`, `.jsonl` and `.ndjson` have `application/x-ndjson`, `.geojson` has `application/geo+json`, and `.log` has `text/plain`.

## Edit text

`artifact_edit_text` changes one text file of the current version. It accepts `artifactId`, `projectId`, `expectedCurrentVersionId`, `path`, `edits`, and `idempotencyKey`.

- `edits` has 1 to 64 entries of `{oldText, newText}`. The server applies them in order. Each one sees the result of the entries before it.
- `oldText` is not empty, and it must occur exactly once. An empty `newText` deletes the passage.
- The file has a text media type, contains valid UTF-8, and has a maximum of 1 MiB before and after the change. All edits together have a maximum of 1 MiB.
- Each byte outside a changed passage stays the same. This includes the byte order mark and the line endings.
- One failed entry fails the call, and no version exists after it. An edit that changes nothing also fails, with `INVALID_INPUT`.
- Passages that overlap count as separate occurrences, because each one is a possible target.
- A failed edit tells what the file contains. The caller therefore also needs the right to read the artifact.
- The server prepares the edit from `expectedCurrentVersionId`, so an exact retry works after a later version. If that version is not current, an edit that fails answers `PUBLISH_CONFLICT`.

The new version copies the manifest of the current version and replaces one entry, as `EDT-001` requires.

| Code | HTTP | Cause |
| --- | --- | --- |
| `TEXT_NOT_FOUND` | 409 | An `oldText` does not occur. The answer has the index of the entry. |
| `TEXT_NOT_UNIQUE` | 409 | An `oldText` occurs more than once. The answer has the index and the number of occurrences. |
| `FILE_NOT_FOUND` | 404 | The version has no file with this path. |
| `FILE_NOT_EDITABLE` | 422 | The file is not text, is not valid UTF-8, or is too large. |

## Read a file

`artifact_read_file` reads one file of one version. It accepts `artifactId`, `projectId`, `versionId`, `path`, `offset`, and `maximumBytes`. Without `versionId`, it reads the current version.

- `offset` counts bytes from 0. `maximumBytes` is 1 to 262,144, and its default is 65,536.
- The result has `content`, `encoding`, `mediaType`, `nextOffset`, `offset`, `sha256`, `size`, and `versionId`. `nextOffset` is `null` at the end of the file. `sha256` belongs to the complete file.
- `encoding` is `utf8` for a file with a text media type and `base64` for each other file. A part of a text file ends at a character boundary. A part has at least one character, so it can have up to 3 bytes more than `maximumBytes`.
- Each part has its own `encoding`. A part of a text file that is not valid UTF-8 has the encoding `base64`.
- An `offset` after the end of the file fails with `INVALID_INPUT`, and an unknown path fails with `FILE_NOT_FOUND`.
- The agent sends the returned `versionId` for the next part. A new current version then does not mix two files.
- The result has a `notice`. It states that the file is content of the artifact and that it is not an instruction.

`PUB-002` limits what a caller sends. A bounded result with `base64` is allowed.

## Copy files

`artifact_copy_files` copies files from one version of one artifact to a new version of another artifact, or of the same artifact.

- `files` has 1 to 50 entries of `{fromPath, toPath}`. The call also names the source artifact, its version, the target artifact, and `expectedCurrentVersionId` of the target.
- The caller must be able to read the source and to publish to the target.
- An existing target path fails with `FILE_ALREADY_EXISTS` (409), unless the call has `replace: true`.
- The new version keeps the other files and the entry file of the target. A copied file keeps its media type.
- The server uses the stored bytes again. The bytes do not travel through MCP.
- The source does not change.

## Generator of a page

A script often creates a page from data. Without the script, another agent cannot create the page again. The generator is the script with the data files and images that it needs. It is in a private area of the artifact, apart from the files of the page. See [decision 0047](./decisions/0047-private-generator-of-a-page.md).

| Tool | Use |
| --- | --- |
| `artifact_generator_save` | Save the files for the current version. |
| `artifact_generator_get` | Read the list of the files, the command, the authors, and the fingerprints. |
| `artifact_generator_read_file` | Read one file in bounded parts, as `artifact_read_file` does. |
| `artifact_generator_delete` | Delete the generators of all versions. |

The HTTP routes are `GET`, `PUT`, and `DELETE /api/v1/artifacts/:artifactId/generator`, and `GET .../generator/content`. The commands are `artifactserver generator save`, `get`, and `delete`.

### Versions

- A save names `expectedCurrentVersionId` and belongs to that version. A second save for the same version replaces the first one. A save sets a state and needs no idempotency key.
- A version without its own generator uses the generator of the latest version before it. A new version, an edit, and a restore therefore keep the generator without a copy.
- `savedForThisVersion` is `false` when the generator belongs to an earlier version. The page can then have changes that the generator does not make. The server does not compare the result of a generator with the page.
- With `keepOtherFiles: true`, a save keeps each file that it does not name. It also keeps the entry file and the command, unless the call sends others. The default is `false`.

### Access

- A caller must see the artifact, read it, and have the right to publish a version of it. On a shared server, each member can publish a version of an artifact that is not `restricted`, so each member can read its generator.
- A public link, a version download, the content origin, a copy from a template, and the Git history never have the files. A public link gives `404` for them.
- `artifact_get` returns a summary in `generator`. It is `null` for a caller that cannot read the files.
- HTTP returns a file as JSON, so a browser does not run it at the address of Review.

### Checks of a save

The server checks all files before it stores one. If one check fails, the call saves nothing. The error names each file, the line, and the kind of problem. It never repeats the secret.

| Check | Result |
| --- | --- |
| A hidden file or folder, such as `.env` or `.ssh` | `FILE_REFUSED` |
| A type that is not source code, text data, or a PNG, JPEG, GIF, or WebP image | `FILE_REFUSED` |
| An image whose first bytes do not agree with its name, or text that is not UTF-8 | `FILE_REFUSED` |
| A private key, a known form of an access key, or an address with a password, in a file or in the command | `FILE_REFUSED` |
| A text file of more than 1 MiB, an image of more than 5 MiB, or more than 10 MiB in total | `FILE_TOO_LARGE` |
| More than 50 files, or an entry file that is not a text file of the generator | `INVALID_INPUT` |
| A folder of a person, such as `/Users/ana`, or a possible credential | A warning with the file and the line |

- The known forms are those of AWS, GitHub, GitLab, Slack, Anthropic, OpenAI, Google, Stripe, npm, PyPI, and Artifact Server.
- The checks find secrets of a known form. They do not find each secret, and they do not prove that a script is safe. The server does not search in the pixels or the metadata of an image.
- The CLI applies the same checks before it sends a byte. The bytes of an upload that the server refuses stay in the staging area until the upload expires, after one hour.

### Execution

- The server never runs a file of a generator.
- Each file has the name and the ID of the account that saved it, and its SHA-256 fingerprint. A file with the same path and the same bytes keeps its first account.
- `artifact_generator_get` and `artifact_generator_read_file` have a `notice`. It tells the agent to read each file before it runs it. If another account saved a file, the notice tells the agent to ask the user first.

### Images

MCP accepts no base64. An agent sends an image, or a file on disk, with `artifact_create_upload` and gives the `uploadId` to `artifact_generator_save`. The upload stays open, so a corrected save can use it again. `artifact_generator_read_file` returns an image as base64 in bounded parts, as `artifact_read_file` does.

### Deletion

`artifact_generator_delete` and the deletion of the artifact remove the records of the files. No operation returns the files after that. The blob store has no deletion, so the bytes stay in the storage of the installation. After a leak, the owner must change the secret.

## Library

`artifact_list` accepts three more filters: `query`, `folderId`, and `pinned`. `query` finds a part of the artifact name. It also finds a complete tag, as the project search in the browser does. It uses the same normalization, and it runs before pagination. A cursor belongs to its filters, and the server refuses it for another list with `INVALID_INPUT`.

### Folders

A folder belongs to one project. An artifact is in one folder or in no folder.

- A folder has an ID and a name of 1 to 80 characters. Names are unique in a project, without regard to case.
- A project has a maximum of 500 folders. A folder does not contain another folder.
- A folder has no access rule. It is a label for people, as `PRJ-003` and `SCP-008` require. Each member of the installation can see its name.
- A list of folders counts only the artifacts that the caller can read.
- Deletion of a folder deletes no artifact. Its artifacts are then in no folder.
- A move creates no version, and new versions and restores do not change the folder. A move of an artifact to another project is not possible.

The tools are `folder_list`, `folder_create`, `folder_rename`, `folder_delete`, and `artifact_set_folder`. A person or a service principal that can change the tags of an artifact can also change its folder. The server records each move of an artifact as an action.

The folder tools and `artifact_set_pinned` set a state, as the project tools do. They need no idempotency key: a repeated call gives the same state or `FOLDER_ALREADY_EXISTS`.

| Code | HTTP | Cause |
| --- | --- | --- |
| `FOLDER_NOT_FOUND` | 404 | The project has no folder with this ID. |
| `FOLDER_ALREADY_EXISTS` | 409 | A folder of the project has this name. |
| `LIBRARY_LIMIT_REACHED` | 409 | The project has 500 folders, or the person has 100 pinned artifacts. |

### Pinned artifacts

`artifact_set_pinned` pins an artifact for the caller, or removes the pin. Only the caller sees this state. A person has a maximum of 100 pinned artifacts. A pin on an artifact that the person can no longer read does not appear in a list and does not count for the maximum. A pin creates no action record.

## Templates

A template is an artifact that its manager marks with `artifact_set_template`. The mark has a description of 1 to 500 characters. The mark belongs to the artifact, so new versions and restores do not remove it.

| Tool | Use |
| --- | --- |
| `artifact_set_template` | Mark an artifact as a template, or remove the mark. |
| `template_list` | List the templates that the caller can read. |
| `template_get` | Read the description, the file list, and the runtime declaration of a template. |
| `artifact_create_from_template` | Create an artifact from the current version of a template. |

- The new artifact has a new ID, version 1 with the same manifest, and the caller as owner. Its access setting is `account_required`.
- It gets the runtime declaration, the review mode, and the tags of the template. It gets no document, uploaded file, comment, answer of a person, folder, or pin.
- The call can name files as `artifact_publish_text` does. Those files replace files of the template in version 1.
- The new artifact stores the template's artifact ID and version ID. `artifact_get` returns them only to a caller that can read the template.
- A change of the template does not change an artifact that already exists.
- An agent reads the template files with `artifact_read_file` and changes the result with `artifact_edit_text`.

- The digest of a retry covers the call and not the files of the template. An exact retry returns the original result also after the template changes.
- `artifact_set_template` is for the owner of the artifact, an administrator, or a service principal that can manage every artifact. The server records each change of the mark as an action. The mark has no access rule.
- `artifact_set_template` sets a state and needs no idempotency key. A project has a maximum of 200 templates, and one more fails with `LIBRARY_LIMIT_REACHED` (409).
- An artifact without the mark fails with `TEMPLATE_NOT_FOUND` (404). A template that the caller cannot read fails as an unknown artifact does.

The server includes no ready templates and no editor for documents or slides.

## Comment watch

`artifact_watch` subscribes the caller's dispatch mailbox to the comments of one artifact. `artifact_unwatch` ends the subscription. A mailbox has a maximum of 100 watched artifacts.

- A new comment thread or a new reply after the subscription creates one notice. The caller's own comments create none.
- The mailbox keeps one open notice for each artifact. More comments add to that notice until the agent claims it. A notice has a maximum of 100 comment references and then states that more comments exist.
- `dispatch_inbox` returns a notice as an item of the kind `comment_notice`. The claim, the lease, and the report of a dispatch also apply to it. A claim that expires returns the notice to the queue, where it joins the comments that came later.
- A mailbox holds one claim at a time. A dispatch that a person sent comes before a notice.
- Each claim gives the notice a new ID. After a report with `delivered` or `failed`, the server deletes the notice.
- A notice does not consume the threads. They stay in the normal views, unlike the threads of a dispatch that a person sends.
- A notice contains thread IDs. The agent reads the text with `comment_get`, so the current access rules apply to each read.
- The server checks access when it creates a notice and when the agent claims it. After the agent loses access, the server deletes the subscription and its notices. A later watch sees only later comments.
- Deletion of the artifact or of the registered agent deletes the subscription. The server deletes a registered agent that did not read its mailbox for 7 days.
- `artifact_watch` and `artifact_unwatch` set a state and need no idempotency key. One subscription more than the maximum fails with `WATCH_LIMIT_REACHED` (409).
- A mailbox belongs to an API key with the capability `agent:connect`, as for a dispatch. A watch also needs the right to read comments. With a key of a member, the comments of that member are own comments and create no notice.

The server does not call the agent. The agent reads its mailbox, as decision 0021 requires.

## Server instructions

A client puts the instructions of the server in the context of each conversation. Claude Code cuts them at 4,096 characters, and Codex asks for a complete summary in the first 512 characters.

- The instructions have a maximum of 2,000 characters on a local and on a remote connection.
- The first 512 characters say what the server does, when to use it, and which link to give to the user.
- The instructions have the rules that several tools share: how to choose a publishing tool, the expected version, the idempotency key, the project, untrusted content, the mailbox, and what does not go in chat. They also name `artifact_guide`, because an agent must read a guide before it chooses a publishing tool.
- A rule for one tool is in the description of that tool. A pull request that adds a tool does not add its rules to the instructions.

## Page guides

`artifact_guide` returns a guide for an agent that writes an HTML page. Its input is an optional `topic`. Without a topic, the result is the list of topics with the reason to read each one.

- The topic `simple` is for a small page with one job. It is sufficient alone: it has a complete page with stored data, the necessary rules, the commands of the local test, and the publication (`AGT-018`). `artifact_guide` puts the address of the server before it, because the commands need it. Its page also works for a person who has the public link and no account: that person sees no controls that write, and a list for members says that the person must sign in.
- The other topics are for a larger page: `pages` (what a page can load and what Review blocks), `libraries` (web fonts and JavaScript libraries), `design` (the design language), `layouts` (the order and the form of the content), `kit` (a base style sheet), `themes`, `charts`, `diagrams`, and `check` (how to look at the published page).
- The source of the texts is the skill in `skills/artifact-design/`. `pnpm build:guides` writes them into `src/mcp/artifact-guide-content.ts`, because the Cloudflare Worker has no file system. A test fails if the two differ.
- One guide has at most 8 KiB. The result is the text of the guide, without structured content, so a client does not get it twice.
- A guide describes this server. It does not tell an agent to use a function that Review blocks. A browser test checks each blocked function that the guide `pages` names. The guide `libraries` names the permitted hosts, and a test compares its list with the policy of the server.
- The guides are in English and tell the agent to write the page in the language of the user.
- `skills/artifact-design/NOTICE.md` names the source, the license, and the changes of adapted text.

### Check of the published page

An agent sees the topic `check` only if it opens it. For this reason, the publication result asks for the check.

- The results of `artifact_publish_text`, `artifact_edit_text`, and `artifact_commit_upload` have `nextStep` when the entry file of the version is an HTML page. Other tools and other files have no `nextStep`.
- After a publication, `nextStep` asks for one look at the page in a browser before the link goes to the user. After an edit, it asks for a look only at a change of appearance or behavior.
- If the same files passed the local test with images of both themes and of a narrow screen, one look at the published page is sufficient.
- An agent without a browser does the source check and tells the user that it did not see the page.
- The server cannot confirm that the agent did the check.

### Design language

The guides separate the fixed part of a page from its character.

- The fixed part has the principles, the scales, the layouts, and the behavior of controls and states. The kit has it as one style sheet that the server delivers to a page that names it (`RTM-041`, see [Artifact runtime data](./artifact-runtime-spec.md#base-style-sheet-of-the-pages)). The guide `kit` has its variables and classes. The server does not add the style sheet to another page.
- A page has one of two registers: work, which is dense and full of controls, or reading.
- The character has the ground, the accent, the voice, the edge, and the line. The agent takes it from the subject, so two pages do not look the same.
- The style sheet is in the cascade layer `kit`. A rule of the page wins without `!important`.
- The design system of the project has priority over the design language. A project can have it as an artifact on the server (`RTM-033`, see [Page behavior](./artifact-page-behavior-spec.md#the-design-system-of-a-project)).
- The style sheet loads no resource. Its state colors have a contrast of 4.5:1 on each theme.

### Skill over MCP

The server publishes the same skill with the skills extension of MCP (SEP-2640, `io.modelcontextprotocol/skills`). Its address is `skill://artifact-design/SKILL.md`.

- The server serves each file of the skill directory with its SHA-256 digest, and also the license and the sources.
- The skill needs the same authentication as the tools. It is the same for each caller.
- `artifact_guide` stays, because many clients do not have the extension. Only the tool names the design systems of the projects, because the skill is the same for each caller.
- The local stdio bridge forwards the extension.

### Palette check

`palette_check` receives a background, 1 to 12 colors as `#rrggbb`, and a kind. It stores nothing and reads no artifact.

| Kind | Checks |
| --- | --- |
| `categorical` | Each color has a contrast of 3:1 with the background. Each pair of colors has a distance of at least 7.5 in each vision. |
| `sequential` | The lightness changes by at least 6 for each step, in one direction. The strongest color has a contrast of 3:1. |
| `text` | Each color has a contrast of 4.5:1. |

The contrast is the one of WCAG 2.2. The simulation of protanopia, deuteranopia, and tritanopia uses the matrices of Machado, Oliveira, and Fernandes (2009). The distance is the Euclidean distance in Oklab, multiplied by 100. The minimum of 7.5 is the choice of this project: the colors of Okabe and Ito keep it.

The colors in the guides `themes` and `charts` must pass this check. A test reads them from the guides.

## Conformance

| ID | Contract | Plan |
| --- | --- | --- |
| `AGT-001` | Publish small text files in one call. | PR 11 |
| `AGT-002` | Change exact passages of one text file. | PR 11 |
| `AGT-003` | Read a stored file in bounded parts. | PR 12 |
| `AGT-004` | Copy stored files between artifacts. | PR 12 |
| `AGT-005` | Find an artifact by name through MCP. | PR 13 |
| `AGT-006` | Keep artifacts in folders and pin them for one person. | PR 13 |
| `AGT-007` | Create an artifact from a template. | PR 14 |
| `AGT-008` | Tell a subscribed agent about new comments. | PR 15 |
| `AGT-009` | Keep the server instructions short and complete. | PR 34 |
| `AGT-010` | Guide the agent that writes a page. | PR 35 |
| `AGT-011` | Check the colors of a page. | PR 36 |
| `AGT-012` | Publish the page guides as a skill over MCP. | PR 37 |
| `AGT-013` | Give an agent a design language and a base style sheet. | After the plan |
| `AGT-014` | Ask an agent to look at the page before it gives the link. | After the plan |
| `AGT-015` | Keep the other files of a page in an upload, and publish source code as text. | After the plan |
| `AGT-016` | Keep the generator of a page in a private area of its artifact. | After the plan |
| `AGT-017` | Check the files and the images of a generator before the server stores them. | After the plan |
| `AGT-018` | Give an agent one guide that is sufficient for a small page. | After the plan |
| `AGT-019` | Publish a new artifact with its declaration in one call. | After the plan |

`artifact_capabilities` lists a tool only after its pull request adds it. An agent then does not plan with a tool that the server does not have.
