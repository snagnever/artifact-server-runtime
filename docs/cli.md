# Command-line interface

Agents normally publish through the [Artifact Server Skill](../skills/artifact-server/SKILL.md) or [MCP](./mcp.md). Use the CLI when you want to publish directly or run operator commands from a terminal.

A packaged release will provide the `artifactserver` command. Its download, verification, and `PATH` setup commands will be added on release day. Until then, run the examples from a source checkout by replacing `artifactserver` with `pnpm artifactserver`.

## Publish an artifact

Publish one finished file or a complete directory:

```sh
artifactserver publish ./report.pdf
artifactserver publish ./dist --public --name "Product prototype" --tag prototype
artifactserver publish ./dist --name "Design proposal" --review-mode annotate
```

New artifacts open in Interact mode by default, so people can use the page immediately. Use `--review-mode annotate` if a click must start a comment. The option applies only when creating an artifact; combining it with `--artifact` is rejected. Later versions preserve the artifact's default. See [Review mode](./review-mode.md) for changing an existing default and sharing a link with a mode override.

Publication returns JSON with three browser links:

| Link | Purpose |
| --- | --- |
| `links.artifact` | The link of the artifact. Share this link. It always opens the current version, with comments for a signed-in person who can see the artifact. |
| `links.review` | The same address as `links.artifact`. |
| `links.version` | Opens the immutable raw version without the Artifact Server interface. |

## Use a remote server

Sign in once, save a named profile, and use it when publishing:

```sh
artifactserver auth login https://artifacts.example.com --name team
artifactserver publish ./dist --profile team
```

## Publish another version

Provide the artifact ID and expected current version:

```sh
artifactserver publish ./dist \
  --artifact art_example \
  --expected-version ver_example
```

The expected version prevents an old client from replacing a newer current pointer.

The new version has only the files of the directory. To replace or add some files and keep the others, add `--keep-other-files`:

```sh
artifactserver publish ./index.html \
  --artifact art_example \
  --expected-version ver_example \
  --keep-other-files
```

The entry file and the routing mode stay the same, so the option does not work with `--entry` and `--routing`.

## Keep the script that creates a page

Save a script, or a directory with the script, its data, and its images, in a private area of the artifact:

```sh
artifactserver generator save art_example ./generator \
  --expected-version ver_example \
  --entry build.py \
  --run "python build.py --out index.html"
```

- Only people who can edit the artifact read the files. A public link never shows them.
- The command stops before it sends a byte if it finds a known form of a password or a key, a hidden file, or another file type. It prints a warning for a private path such as `/Users/ana`.
- `--entry` is optional if the directory has only one text file.
- `--keep-other-files` keeps the saved files that the directory does not have.

Get the files in a new directory, or delete them for all versions:

```sh
artifactserver generator get art_example --output ./generator
artifactserver generator delete art_example
```

`generator get` never runs a file. Without `--output`, it prints only the list with the author and the fingerprint of each file. Read a script before you run it.

## Import documents

An artifact with a [runtime declaration](./page-data.md) stores JSON documents. Import a directory of `.json` files into one shared collection:

```sh
artifactserver data import ./tasks \
  --artifact art_example \
  --collection tasks
```

- Each file is one document. Its name without `.json` is the document ID, and its content must be a JSON object.
- The command reads only the files directly in the directory. It lists the names that it ignored.
- An existing document stops the import. Add `--replace` to replace existing documents. The command never deletes a document.
- The command sends batches of up to 50 documents. If a batch fails, that batch writes nothing, and the command stops. The output says how many documents the earlier batches wrote.
- At the limit of writes per minute, the command waits and then continues. By default, it writes 300 documents per minute.

Run `artifactserver --help` or `artifactserver <command> --help` for the complete command reference.
