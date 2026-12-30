# 0076: The open part and the commercial part

**Status:** Accepted
**Date:** December 30, 2026

Amends [decision 0062](./0062-workspaces-roles-and-closed-projects.md). The requirements WSP-001
through WSP-007 and WSP-009 through WSP-012 leave the ledger of this repository.

## Decision

One question gives the place of each function: does one company with its own installation use it?

- **Yes:** the function is open. It is in this repository, under the MIT License or the Apache
  License 2.0.
- **No, only a service with many customers uses it:** the function is commercial. It is in another
  repository, which is not public.

| Open | Commercial |
| --- | --- |
| Publishing, versions, comments, pages with data, MCP | Many workspaces in one process |
| People, the three roles, and closed projects | One account for many workspaces, sign-up, and the menu of workspaces |
| Sign-in of a company, groups, and each deployment package | Invitations by link |
| Themes, brand color, and logo | Reports of public pages, and the commands of the operator |
| Block of a public link, and deletion of old data | Deletion of an account and of a workspace |
| Limits of stored files and of requests | Plans and billing |

## How the parts connect

- The commercial part uses this repository as a library, at a fixed commit. There is no second copy
  of the product.
- `createInstallationRuntime` accepts `WorkspaceAccess`. With it, the server has the routes for the
  menu of workspaces, the invitations, and the reports. Without it, these routes do not exist.
- `runCli` accepts a function that adds commands.
- `parseSharedServiceConfiguration` reads the settings that the two parts share.
- No file of this repository imports the commercial part.

## What stays here for now

- The three screens of the hosted service: the menu, the invitations, and the reports. An
  installation does not show them.

## The tables of the hosted service

Some of the Postgres migrations 41 to 48 created tables, functions, and row-level security that only the
hosted service used. The commercial part has them now, with its own migrations.

- The migrations 41 to 48 keep their numbers and names, and create only what an installation uses.
  Migration 45 and three others do nothing now.
- Migration 49 removes the eight tables, their functions, and the row-level security from an older
  database, but only when all eight tables are empty. A database with a row in one of them belongs
  to the hosted service, and the migration changes nothing in it.
- After migration 49, an upgraded installation and a new one have the same schema. A backup needs
  this, because a restore compares the tables.
- An earlier version does not start on a database with migration 49.
- SQLite and D1 never had these tables, so they have no new migration.
- The column `account_session_digest` of `application_sessions` stays. It names the session of the
  login host that gave the session, and it has no value in an installation.
- The hosted service gives its own client to a database with `PostgresDatabase.withClient`.

## Versions that are already public

The versions before this decision contain the workspace service under the two open licenses. Their
license does not change, and the history of this repository stays.

## Rejected alternatives

- **A folder with a commercial license in this repository.** One repository is simpler, but only the
  license protects the code.
- **A new history without the old files.** GitHub keeps the commits of a pull request and of a fork
  network, so the cost is high and the old files stay available.
