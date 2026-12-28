# 0057: Help shows the open source licenses, and each build writes the list

**Status:** Accepted
**Date:** December 28, 2026

Adds ADM-017. The contract is in the
[single-application administration spec](../single-application-administration-spec.md#open-source-licenses).

## Decision

1. **Help** has the screen **Open source licenses**. It credits Artifact Server and lists
   each library and font that a browser receives, with the complete license.
2. The build writes `licenses.json` for the screen and `licenses.txt` for a person who
   reads the files. The server delivers both without a session.
3. The build stops when a package has no license name or no license file.

## Why

The licenses ask that the copyright notice stay with each copy of the code. The browser
of each person receives a copy, and the minified files had no notices.

## Recorded decisions

### A plugin and not `build.license` of Vite

Vite lists only the JavaScript packages of its own build. It leaves out Mermaid and the
scripts for pages, which esbuild builds separately, the fonts, and the packages that
only have styles. It also writes a name without a text when a package has no license
file. The plugin reads the output of all the builds and stops in that case.

### Some licenses come from a different source

`@plannotator/ui` 0.31.0 and three other packages do not declare the complete license.
[`apps/web/licenses`](../../../apps/web/licenses/README.md) records the source for each one.

### Only the packages that a browser receives

The local package and the container image also contain the packages of the server. Each
of those is in `node_modules` with its own license file.
