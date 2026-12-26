# Artifact runtime services

**Status:** The application (`RTM-025`) is implemented.
**Owner:** Artifact runtime
**Companion documents:** [Runtime capabilities](./artifact-runtime-capabilities-spec.md), [Conformance ledger](./conformance.yml), [Decision 0043](./decisions/0043-artifact-as-a-browser-application.md)

## Outcome

A person installs an artifact as an application of the browser. The page receives no key and no token.

This document extends [Runtime capabilities](./artifact-runtime-capabilities-spec.md). The consent request and the confirmations of that document apply here.

## Application

A person installs an artifact as an application of the browser. It opens in its own window, with its own name and icon.

- `/app/:artifactId` on the application origin opens Review for the current version, in full screen and without the navigation of the installation. The parameter `project` names the project, as in Review. The consent state, the confirmations, and the way to end the access of the page stay visible.
- The address needs a session, as Review does. A person without access gets the answer for an unknown artifact.
- `GET /api/v1/artifacts/:artifactId/application/manifest` is the application manifest. `id` and `scope` are `/app/:artifactId`. `start_url` adds the project, and `display` is `standalone`. The name is the title of the artifact.
- The manifest and the icon need the session of the person. The page links the manifest with `crossorigin="use-credentials"`. Without access, both answer like an unknown artifact, so a title does not reach a person without access.
- The icon is an SVG image with the first letter of the title and a color from the artifact ID. If the current version has a square PNG file `app-icon.png` in its root directory, the manifest names that file first. The file has 192 to 1,024 pixels on each side and a maximum of 256 KiB. `application/icon.svg` and `application/icon.png` return the two icons.
- The Share panel of Review has the link "Open as an app". The new page shows "Install as an app" when the browser offers the installation. If the browser does not offer it, the page shows no such button.
- In the installed window, the controls of Review start hidden. The person can show them, and "Open in Review" opens the browser.
- No other page of the application origin has a manifest. A manifest with the scope `/` would contain each artifact.
- The application has no service worker. It does not work offline.
- Each application of one installation uses the same session and the same browser permissions, because the origin is the same.
- A removed artifact keeps its icon on the device. The window then shows the answer for an unknown artifact.
- A native application is outside this document: files of the disk, a terminal, global shortcuts, and a tray icon.

A page needs no capability for this function, and it cannot start the installation.

## Conformance

| ID | Contract | Plan |
| --- | --- | --- |
| `RTM-025` | Install an artifact as an application of the browser. | PR 31 |
