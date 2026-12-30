# 0069: Control of public links

**Status:** Accepted and implemented
**Date:** December 30, 2026

Adds AUTH-046, AUTH-047, and WSP-009. Amends AUTH-018 and
[decision 0062](./0062-workspaces-roles-and-closed-projects.md). AUTH-006, the switch that
stops all public links of an installation, keeps its status.

[Decision 0076](./0076-open-and-commercial-parts.md) moved the parts for many workspaces to another
repository, with their requirements: WSP-001 through WSP-007 and WSP-009 through WSP-012.

## Context

An admin can close a public link, but the author can open it again in the next second. A person
who loses the access to an installation keeps the public pages online. In the workspace service,
the address of a public page belongs to the operator, and a visitor has no way to report a page
that deceives people. The service cannot be open to the public in this state.

## Decision

### Block

- An admin or an owner who closes a public link can also block it. The option **Keep closed** of
  the dialog is on. In the API, `block` of `POST /api/v1/administration/public-links/make-private`
  is `false` without a value, so an existing client does the same work as before.
- While a block is active, no person, key, or agent tool opens the public link of the artifact.
  The answer is 403 with the code `PUBLIC_LINK_BLOCKED`. The rule also applies to admins: they
  end the block first.
- The end of a block does not open the link. A person who can change the access opens it.
- A block changes nothing else. The members read the artifact, and the owner publishes versions.
- The operator of the workspace service has a block that an admin of the workspace cannot end.
  It replaces the block of an admin.
- A block that ended stays as a record with its times and the two principals.

### Suspension

- The public links of a deactivated owner do not work. The server checks the owner at each read
  and changes no artifact. The links work again after the reactivation of the person or after the
  transfer of the artifact to another member.
- The rule applies to each installation. The inventory of public links keeps the artifact and says
  that it is offline.
- An owner without a membership, such as a service key, has no person to deactivate. Its links
  continue to work.

### Report

- Only the workspace service has reports. In a standalone installation, the operator and the
  authors are the same organization.
- Each public link of the service opens in the public viewer. Below the page, the viewer has the
  link **Report this page**. The page is in a sandboxed frame, so its author cannot hide the link.
- The form is at `account.<domain>/report`. It has no script and needs no account. The visitor
  gives the address, the reason, and a text of a maximum of 2,000 characters. The email is optional.
- The answer for a private page is the answer for a page that does not exist.
- One page keeps a maximum of 20 open reports and one workspace a maximum of 1,000. The service does
  not store more, and the visitor gets the usual answer.
- The admins and owners of the workspace read the reports in **Shared links**. Only the operator
  sees the email of the visitor, because the author of a bad page can be the admin.
- The operator uses the commands `workspace reports`, `workspace block-link`, and
  `workspace unblock-link`. The first one also shows the reports that an admin dismissed.
- A list shows only the reports of pages that are public at that time.

## Consequences

- The database gets the table `public_link_blocks`, and Postgres also gets `public_link_reports`.
- A public link of the service has one more step, the viewer, also for a page without a runtime.
- The address of a version at the content host shows no link to the form. The form accepts this
  address.
- A blocked author can publish the same files as a new artifact. An admin then deactivates the
  person, which takes all of their public pages offline.
- The service sends no email about a report. The operator reads the list with the command.
- The deletion of the files and the request limits have their own pull requests.

## Rejected alternatives

### A new access setting

A setting such as `blocked` mixes two questions: who can read the artifact, and what an admin
permits. A restricted artifact can also have a block.

### Close each link of a deactivated person

The change of each artifact is slow for a person with many artifacts, and the reactivation cannot
know which links were public.

### The form in the viewer

The viewer has the address of the workspace. A person who does not trust a page of this workspace
gives the report to the host of the operator.
