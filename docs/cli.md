# Command-line interface

Agents normally publish through the [Artifact Server Skill](../skills/artifact-server/SKILL.md) or [MCP](./mcp.md). Use the CLI when you want to publish directly or run operator commands from a terminal.

A packaged release will provide the `artifactserver` command. Its download, verification, and `PATH` setup commands will be added on release day. Until then, run the examples from a source checkout by replacing `artifactserver` with `pnpm artifactserver`.

## Publish an artifact

Publish one finished file or a complete directory:

```sh
artifactserver publish ./report.pdf
artifactserver publish ./dist --public --name "Product prototype" --tag prototype
artifactserver publish ./dist --name "Interactive prototype" --review-mode interact
```

New artifacts open in Annotate mode by default. Use `--review-mode interact` to let people click and use an HTML prototype immediately, or `--review-mode annotate` to select the default explicitly. The option applies only when creating an artifact; combining it with `--artifact` is rejected. Later versions preserve the artifact's default. See [Review mode](./review-mode.md) for changing an existing default and sharing a link with a mode override.

Publication returns JSON with three browser links:

| Link | Purpose |
| --- | --- |
| `links.review` | Opens the exact version full screen with comments. Share this link first. |
| `links.artifact` | Opens the stable link that follows the current version. |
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
