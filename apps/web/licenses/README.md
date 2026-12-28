# Licenses that packages do not declare

The build puts the license of each package that a browser receives in
`licenses.json` and `licenses.txt`. It stops when a package has no license file or
no license name.
This directory has the texts for those packages. `open-source-licenses-plugin.ts`
names the text of each package. A license file in the package always comes first.

| Text | Packages | Source |
| --- | --- | --- |
| `plannotator.txt` | `@plannotator/ui` 0.31.0 and `@plannotator/core` 0.24.0 | Neither package names a license. `@plannotator/opencode` 0.27.7 comes from the same repository and the same day, August 23, 2026. Its `package.json` says `MIT OR Apache-2.0`, and its README says "Copyright 2025 backnotprop". The text is the MIT License with that notice. |

`@hugeicons/core-free-icons` 4.2.3 says `MIT` in its `package.json` and has no
license file. The build uses the file of `@hugeicons/react`, from the same owner.
`khroma` 2.1.0 has the MIT License in its `license` file and no license name in its
`package.json`.

Before you add a text, find the license in a source of the owner, and write that
source in the table.
