# Operate the workspace service

One process can serve many customers from one Postgres database and one object store. Each customer is a **workspace** with its own address, such as `acme.example.com`. A standalone installation does not need this page and does not change.

A person has one **account** for all workspaces. An operator creates a workspace with a command, or each person creates one when the sign-up is open.

## Prepare the addresses

1. Choose the parent origin of the workspaces, for example `https://example.com`. The workspace `acme` is at `https://acme.example.com`.
2. Choose a content domain with a different registrable domain, for example `pages.example.net`. All workspaces use it.
3. Point `*.example.com` and `*.pages.example.net` to the service, and get a wildcard certificate for each one.
4. Configure the proxy to keep the `Host` header and to set `X-Forwarded-Proto: https`. The host selects the workspace. The service uses no other header, query, path, or token for this. The proxy must also add the address of the visitor to `X-Forwarded-For`. If a request passes more than one proxy, set `ARTIFACT_SERVER_PROXY_COUNT` to their number.
5. Register one address at the identity provider: `https://account.example.com/auth/callback`. Each login of the service uses it. A new workspace needs no change at the provider.

## Configure the service

| Variable | Value |
| --- | --- |
| `ARTIFACT_SERVER_WORKSPACES_ORIGIN` | The parent origin, for example `https://example.com` |
| `ARTIFACT_SERVER_CONTENT_DOMAIN` | The content domain of all workspaces |
| `ARTIFACT_SERVER_DATABASE_URL` or `_FILE` | One Postgres database. The service uses the role `artifact_service`, and the migrations use the owner of the tables. |
| `ARTIFACT_SERVER_POSTGRES_MAX_CONNECTIONS` | The maximum for all workspaces of one process together. The default is 10. |
| `ARTIFACT_SERVER_OIDC_*` or `ARTIFACT_SERVER_WORKOS_*` | One login provider |
| `ARTIFACT_SERVER_THEME`, `ARTIFACT_SERVER_THEME_COLOR` | The look of the account pages, and of each workspace that chose none. The themes are in the [administration spec](../project/spec/single-application-administration-spec.md#appearance). |
| `ARTIFACT_SERVER_SIGN_UP` | `open` lets each person with a verified email create a workspace. The default is `closed`. |

The variables of the object store, the limits, and the session are the same as in a standalone installation. Each limit applies to each workspace. The service also limits the stored files and the requests, see [Limits of each workspace](#limits-of-each-workspace).

The service refuses the settings of one installation: `ARTIFACT_SERVER_ORIGIN`, `ARTIFACT_SERVER_INSTALLATION_ID`, `ARTIFACT_SERVER_API_TOKEN`, and `ARTIFACT_SERVER_BOOTSTRAP_ADMIN_EMAIL`. It also refuses automatic admission, issuer groups, a directory, and Git history. A standalone server refuses `ARTIFACT_SERVER_WORKSPACES_ORIGIN`.

## Create the two database roles

Each query of the service names its workspace, and Postgres hides the rows of the other workspaces (row-level security). Postgres does not limit the owner of the tables, so the service needs a second role:

- The **owner** runs the migrations and the `workspace grant-role` command. It can be the role that you have now.
- The **service role** serves the workspaces. It does not own the tables, is not a superuser, and has no `BYPASSRLS`.

Create the service role one time, with a password of your own:

```sql
CREATE ROLE artifact_service LOGIN PASSWORD '...';
```

## Start the service

Run the first two commands with the address of the owner in `ARTIFACT_SERVER_DATABASE_URL`, and the last one with the address of the service role:

```sh
artifactserver migrate apply
artifactserver workspace grant-role artifact_service
artifactserver start-workspaces --host 0.0.0.0 --port 8787
```

Run `workspace grant-role` again after each `migrate apply`, because a new version can add tables. The service does not start when Postgres does not limit its role, or when the role cannot use a table. The message names the cause.

`/health` and `/ready` answer only at a host that is not below one of the two domains, such as the IP address of the container. Configure the health check to use this address.

## Limits of each workspace

Without a setting, a workspace can store 10 GiB and receive 12,000 requests in one minute. One person can send 1,200 requests in one minute, and one network address without a login 3,000. [Limit stored files and requests](./deployment.md#limit-stored-files-and-requests) has the variables and the exact rules.

- A workspace at its limit does not change the other workspaces. Its visitors and members wait together.
- One workspace uses at most half of the database connections of a process at the same time. Set `ARTIFACT_SERVER_POSTGRES_MAX_CONNECTIONS` to 4 or more.
- All workspaces have the same limits. A limit for one customer does not exist yet.

## Accounts and sign-up

`https://account.example.com` is the host of the accounts. The name `account` is reserved, so no workspace can have it. The page shows the workspaces of the person. While the sign-up is open, it also shows the form of a new workspace, with a name and an address.

- An account needs an email that the provider confirms as verified (`email_verified` is `true` in the ID token). A provider that does not send this claim cannot serve the accounts.
- The person who creates a workspace is its owner and gets the project **General**. One account creates a maximum of 5 workspaces.
- A login with another provider and the same verified email uses the same account. A second login of the same provider with this email is refused.
- To enter a workspace, the account host gives the browser a code. The code works once, for 60 seconds, in one workspace. The workspace then starts its own session, which ends with the session of the account at the latest.
- A person with two or more workspaces has a menu at the top left to change the workspace. A person with one workspace sees its name there. The change does not ask for the login again, and the service checks the membership at each change.
- A sign-out in a workspace or at the account host ends each session of that browser. The sessions of other browsers continue. With more than one process, another process can accept an ended session for 30 seconds.

Each workspace keeps its own members and roles. A person without an active membership gets the same page as for an address that does not exist.

## Invite people

An admin or an owner opens **Settings > People > Invite person**, writes an email address, and selects the role Member or Admin. The service answers with a link and sends no email, so the admin sends the link to the person.

- The link works once, for 7 days, and only for an account with this verified email address. A forwarded link gives no access.
- The person signs in, or creates an account with the first login, and accepts with a button. The person then enters the workspace. This also works while the sign-up is closed.
- The link is visible one time, because the service stores only a digest of its secret. A new invitation of the same address replaces the last one.
- The list of people shows the invitations that wait, and an admin can cancel each one. A workspace has a maximum of 100.
- An invitation ends when the person who sent it loses the role Admin or Owner, or the access.

## Control the public pages

Each public link of a workspace opens in a viewer with the link **Report this page**. The form is at `https://account.example.com/report`. A visitor needs no account.

An admin of the workspace sees the reports in **Settings > Shared links**. The admin can close the public link or dismiss the report. With **Keep closed**, the author cannot open the link again. When an admin deactivates a person, all public pages of this person go offline.

The operator has three commands. They work with each of the two roles.

```sh
artifactserver workspace reports
artifactserver workspace block-link https://acme.example.com/artifacts/art_...
artifactserver workspace unblock-link https://acme.example.com/artifacts/art_...
```

- `reports` lists the open and the dismissed reports about pages that are public now. Only this list has the email of the visitor. The service sends no message about a new report, so run the command regularly.
- `block-link` closes the public link. An admin of the workspace cannot open it again. The command also accepts the address of the content host.
- `unblock-link` ends the block. The link stays closed until a person of the workspace opens it.

To close all pages of a workspace, use `workspace remove`. One page keeps a maximum of 20 open reports and one workspace a maximum of 1,000.

## Manage the workspaces

These commands work with each of the two roles.

```sh
artifactserver workspace create acme --title "Acme Research" --owner-email owner@acme.example
artifactserver workspace list
artifactserver workspace remove acme
artifactserver workspace restore acme
```

A name has 3 to 40 lowercase letters, digits, and hyphens. The service keeps names such as `www`, `app`, and `api`. The title is the name that people read. The person with the address of the owner becomes the first owner at the first login. This person invites the other members in **Settings**.

`remove` closes the address and the pages of the workspace, and `restore` opens them again. The service deletes the data after the time in [Delete data](#delete-data). A running process can use the previous state for 10 seconds. The same limit applies to a new workspace when a person opened its address a moment before the creation.

## Delete data

The service deletes the data of a removed workspace 30 days after the removal: the rows in the database, the files in the object store, and then the name. `ARTIFACT_SERVER_DELETED_DATA_RETENTION_DAYS` changes this time, and `forever` keeps the data. The same time applies to a deleted artifact. See [Set the time to keep deleted data](./deployment.md#set-the-time-to-keep-deleted-data).

**A workspace.** An owner selects **Delete** below the workspace at `https://account.example.com` and writes the address name to confirm. The workspace closes at once for each member. Only the operator can restore it before the end of the time.

**A person.** A person selects **Delete account** on the same page and writes the email to confirm. Nobody can undo this.

| Data | Result |
| --- | --- |
| Account, logins, sessions, memberships, keys, and agents | Deleted |
| Private artifacts, personal documents of pages, visits, and pins | Deleted |
| Other artifacts of the person | They stay in the workspace, and their public links close. An admin can transfer them. |
| Comments and replies | They stay with the name "Deleted person". |
| Shared documents and uploaded files of a page | They stay with a random ID. |

The only owner of an active workspace cannot delete the account. This person first gives the role Owner to another member, or deletes the workspace.

The operator has two commands that delete without a wait. Each one needs the same name or address again:

```sh
artifactserver workspace delete acme --confirm acme
artifactserver workspace delete-account person@acme.example --confirm person@acme.example
```

`delete` works from 10 minutes after `workspace remove`, because no process uses the workspace then. If a deletion stops, `workspace list` shows the status `deleting`, and the next cleanup continues. This status has no way back.

These places keep their copy: the backups, the old versions of a bucket with versioning, and the logs of your infrastructure. Set a retention time for each one. The service also cannot find personal data in the text of a comment or of a page. With more than one process, another process can accept a key or a session of a deleted person for 30 seconds.

## Find a failure

A workspace that does not start answers with status 503. The other workspaces continue. Each log line of a workspace has the field `workspace`. A failure of a start or of the cleanup of uploads also has the field `failure`. When the login provider does not answer, the account host shows a page with status 503, and the sessions that exist continue.
