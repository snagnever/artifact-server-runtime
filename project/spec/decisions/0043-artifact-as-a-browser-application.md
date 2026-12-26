# 0043: A person can install an artifact as a browser application

**Status:** Accepted
**Date:** December 26, 2026

Recorded as RTM-025. The contract is in the
[runtime services spec](../artifact-runtime-services-spec.md#application).

## Decision

Each artifact has its own application manifest on the application origin, with
the scope `/app/:artifactId`. The browser installs it. The window opens Review
for that artifact, without the navigation of the installation.

## Why

The application must keep the consent, the confirmations, and the session. All
of them belong to Review on the application origin. An application on the
content host would have no connection to the document store.

A version has its own content origin. An application there would stay on one
version.

The guide of web.dev recommends one origin for each application, because
applications on one origin share storage and permissions. Here this is the
wanted result: one session serves each artifact of the installation. Scopes
that do not contain each other prevent the problems of nested applications.

A test in Chromium 159 shows that the browser offers the installation with a
manifest that needs the session, an SVG icon, and no service worker. The
manifest must be linked with `crossorigin="use-credentials"`. Without it, the
browser sends no cookie, and the installation is not available.

We did not adopt these alternatives:

- **A service worker.** It would control pages of the application origin and
  could show an old state of the consent or the access.
- **A manifest without a session.** It would show the title of a private
  artifact to each person who knows its address.
- **A native application.** Files, a terminal, and global shortcuts need a
  separate program on the computer of the person.

## Limits

- The application does not work offline.
- The offer to install depends on the browser. We tested only Chromium.
- A member selects the title of an artifact, and the title is the name of the
  application. The installation window of the browser also shows the origin.
