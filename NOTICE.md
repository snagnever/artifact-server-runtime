# Notice

Artifact Lib is a modified version of [Artifact Server](https://github.com/plannotator/artifact-server).

Artifact Server is © 2026 backnotprop, under the [MIT License](./LICENSE-MIT) or the [Apache License, Version 2.0](./LICENSE-APACHE), at your option. Both license files are unchanged. Artifact Lib uses the same two licenses.

## Changes

Artifact Lib starts from commit `d7ba3ba` of Artifact Server, of 2026-12-25. The changes began on 2026-12-26. The main ones are:

- pages with data: shared and personal documents, files, live updates, and the permissions of a page
- more MCP tools: publish and edit text, read and copy files, templates, folders, pins, comment watch, and page data
- guides for the agent that writes a page
- private storage for the script that creates a page
- access statistics, simpler screens, themes, three languages, and short motion in the interface
- the name Artifact Lib and its logo

To list each changed file and the author of each change, run this command in a clone of the repository:

```sh
git log --stat d7ba3ba..HEAD
```

## Other sources

- The directory [`skills/artifact-design`](./skills/artifact-design/NOTICE.md) contains text adapted from Anthropic, under the Apache License, Version 2.0.
- The interface uses the packages `@plannotator/ui` and `@plannotator/core` of [Plannotator](https://github.com/backnotprop/plannotator), © 2025-2026 backnotprop, under the MIT License or the Apache License, Version 2.0. This repository [changes one of them](./apps/web/patches/README.md).
- The web build contains `licenses.txt`, with the licenses of Artifact Server and of each library and font that a browser receives. The server delivers it at `/licenses.txt`, and Help > Open source licenses shows the same list. `page-fonts/licenses.txt` stays with the fonts for pages.
