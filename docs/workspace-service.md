# Operate the workspace service

One process can serve many customers from one Postgres database and one object store. Each customer is a **workspace** with its own address, such as `acme.example.com`. A standalone installation does not need this page and does not change.

A person has one **account** for all workspaces. An operator creates a workspace with a command, or each person creates one when the sign-up is open. Invitations by email and row-level security do not exist yet. Do not open the service to the public before row-level security exists (`WSP-004`).

## Prepare the addresses

1. Choose the parent origin of the workspaces, for example `https://example.com`. The workspace `acme` is at `https://acme.example.com`.
2. Choose a content domain with a different registrable domain, for example `pages.example.net`. All workspaces use it.
3. Point `*.example.com` and `*.pages.example.net` to the service, and get a wildcard certificate for each one.
4. Configure the proxy to keep the `Host` header and to set `X-Forwarded-Proto: https`. The host selects the workspace. The service uses no other header, query, path, or token for this.
5. Register one address at the identity provider: `https://account.example.com/auth/callback`. Each login of the service uses it. A new workspace needs no change at the provider.

## Configure the service

| Variable | Value |
| --- | --- |
| `ARTIFACT_SERVER_WORKSPACES_ORIGIN` | The parent origin, for example `https://example.com` |
| `ARTIFACT_SERVER_CONTENT_DOMAIN` | The content domain of all workspaces |
| `ARTIFACT_SERVER_DATABASE_URL` or `_FILE` | One Postgres database |
| `ARTIFACT_SERVER_POSTGRES_MAX_CONNECTIONS` | The maximum for all workspaces of one process together. The default is 10. |
| `ARTIFACT_SERVER_OIDC_*` or `ARTIFACT_SERVER_WORKOS_*` | One login provider |
| `ARTIFACT_SERVER_SIGN_UP` | `open` lets each person with a verified email create a workspace. The default is `closed`. |

The variables of the object store, the limits, and the session are the same as in a standalone installation. Each limit applies to each workspace.

The service refuses the settings of one installation: `ARTIFACT_SERVER_ORIGIN`, `ARTIFACT_SERVER_INSTALLATION_ID`, `ARTIFACT_SERVER_API_TOKEN`, and `ARTIFACT_SERVER_BOOTSTRAP_ADMIN_EMAIL`. It also refuses automatic admission, issuer groups, a directory, and Git history. A standalone server refuses `ARTIFACT_SERVER_WORKSPACES_ORIGIN`.

## Start the service

```sh
artifactserver migrate apply
artifactserver start-workspaces --host 0.0.0.0 --port 8787
```

`/health` and `/ready` answer only at a host that is not below one of the two domains, such as the IP address of the container. Configure the health check to use this address.

## Accounts and sign-up

`https://account.example.com` is the host of the accounts. The name `account` is reserved, so no workspace can have it. The page shows the workspaces of the person. While the sign-up is open, it also shows the form of a new workspace, with a name and an address.

- An account needs an email that the provider confirms as verified (`email_verified` is `true` in the ID token). A provider that does not send this claim cannot serve the accounts.
- The person who creates a workspace is its owner and gets the project **General**. One account creates a maximum of 5 workspaces.
- A login with another provider and the same verified email uses the same account. A second login of the same provider with this email is refused.
- To enter a workspace, the account host gives the browser a code. The code works once, for 60 seconds, in one workspace. The workspace then starts its own session, which ends with the session of the account at the latest.
- A person with two or more workspaces has a menu at the top left to change the workspace. The change does not ask for the login again, and the service checks the membership at each change.
- A sign-out in a workspace or at the account host ends each session of that browser. The sessions of other browsers continue. With more than one process, another process can accept an ended session for 30 seconds.

Each workspace keeps its own members and roles. A person without an active membership gets the same page as for an address that does not exist.

## Manage the workspaces

```sh
artifactserver workspace create acme --title "Acme Research" --owner-email owner@acme.example
artifactserver workspace list
artifactserver workspace remove acme
artifactserver workspace restore acme
```

A name has 3 to 40 lowercase letters, digits, and hyphens. The service keeps names such as `www`, `app`, and `api`. The title is the name that people read. The person with the address of the owner becomes the first owner at the first login. This person adds the other members in **Settings**.

`remove` closes the address and the pages of the workspace. It deletes no data, and `restore` opens them again. A running process can use the previous state for 10 seconds. The same limit applies to a new workspace when a person opened its address a moment before the creation.

## Find a failure

A workspace that does not start answers with status 503. The other workspaces continue. Each log line of a workspace has the field `workspace`. A failure of a start or of the cleanup of uploads also has the field `failure`. When the login provider does not answer, the account host shows a page with status 503, and the sessions that exist continue.
