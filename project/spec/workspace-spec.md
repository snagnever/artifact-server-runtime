# Workspaces, roles, and closed projects

**Status:** The roles (ROL-001 and ROL-002) and the closed projects (PRJ-005 through PRJ-010) are implemented. Many workspaces in one process (WSP-001, WSP-002, WSP-003, and WSP-008), the second barrier in the database (WSP-004), the accounts with the sign-up (WSP-005), the change of workspace (WSP-006), the invitations (WSP-007), and the reports of public pages (WSP-009) are implemented. The [conformance ledger](./conformance.yml) has the status of each requirement.
**Owner:** Authorization and projects
**Companion documents:** [Decision 0062](./decisions/0062-workspaces-roles-and-closed-projects.md), [Decision 0035](./decisions/0035-artifact-owner-and-restricted-access.md), [Administration spec](./single-application-administration-spec.md), [Conformance ledger](./conformance.yml)

## Outcome

A person signs in once and sees the workspaces that they belong to. In a workspace, they see the open projects and the closed projects that name them. Three rules answer who can see an artifact: the role in the workspace, the access of the project, and the level of the artifact.

A standalone installation has the same roles and projects. It has one workspace, no sign-up, and no switcher.

## Terms

| Term | Meaning | In the code of today |
| --- | --- | --- |
| Account | The login of one person in the hosted service | Does not exist |
| Workspace | The customer: a company, a team, or one person | Installation |
| Member | The relation between a person and a workspace, with one role | Installation member |
| Project | A group of artifacts for one purpose: a work with an end, such as Review of the contract, or an area, such as Marketing | Project |
| Person in a project | A member that the list of a closed project names | Row of `project_people` |

The code keeps the name `installation` for the boundary of the data. The interface shows **Workspace**.

## Roles

| Action | Member | Admin | Owner |
| --- | --- | --- | --- |
| Create a project and publish artifacts | Yes | Yes | Yes |
| Enter an open project | Yes | Yes | Yes |
| Enter a closed project | Only with an invitation | Yes | Yes |
| Admit and remove people, and change Member and Admin | No | Yes | Yes |
| Give and take the role Owner | No | No | Yes |
| Billing and deletion of the workspace | No | No | Yes |

- An owner has each right of an admin. An admin has each right that `administrator` has today, except the rows of the owner.
- A workspace has at least one active owner. The server refuses each change that would leave none, also when two changes arrive at the same time.
- The groups of an identity provider set Admin and Member. They never give Owner. An active owner keeps the role while one of the configured groups names them. Without a group, an owner is deactivated, except the last active owner. A deactivated owner who returns to a group gets the role of the group.
- An owner gives and takes the role Owner, also when groups set the other roles.
- The configured initial administrator becomes the first owner at their first login. With groups, this needs an administrator group and an installation without an active owner.
- An admission gives Admin or Member. An owner names another owner with a change of role. Nobody changes their own role.
- Without an active owner, one active administrator stays. This state is possible only when groups admitted each person.
- If the only owner leaves, nobody else can name an owner. The documentation recommends two owners.
- The API and the databases use the values `owner`, `administrator`, and `member`. The screen shows **Owner**, **Admin**, and **Member**.
- The local owner of a local installation has the role Owner.
- The migration gives Owner to the oldest active administrator. Each other administrator becomes Admin.
- A service principal has no role.
- A key creates a project only with the capability `project:manage`, also the key of a member.

## Access of a project

A project is `open` or `closed`. A new project is `open` unless its creator selects `closed`. The default project is always `open`.

| Caller | Open project | Closed project |
| --- | --- | --- |
| Owner or admin, directly in the browser or with an MCP login | Enters | Enters |
| Member in the list of the project | Enters | Enters |
| Member outside the list | Enters | The project does not exist |
| Key of a person, also of an admin | Enters | Enters only if the list names this person |
| Service key and installation token | Enters, with its capabilities | The project does not exist |
| Person without a login | Only public links | Only public links |

- A person who enters a project reads and changes each artifact in it, except the artifacts with **Only me**.
- "Does not exist" means the status and the body of an unknown ID, on each HTTP route, MCP tool, and mutation. An idempotent replay follows the same rule.
- Lists, search, tag filters, counts, folders, pins, statistics, comments, dispatches, templates, the design system, generators, and page data follow the rule. The filter is in the query, so that pages of a list stay complete.
- A page in a closed project can name only people who can enter the project.
- A content session, a preview lease, and a live session check the holder again on each read. A person who leaves the list loses the open page at the next read.
- The Git history mirror receives nothing from a closed project. Closing a project deletes the copies that the provider has. After the project opens again, an administrator can turn Git history on for it, but an artifact whose copy was deleted gets no new copy.
- An agent outside the list gets no work from a closed project, also when the work was in its queue before the project closed. Its subscriptions to comments there end.
- An artifact cannot move to another project, as today.

### Who changes a project

| Action | Person in the project | Creator, admin, or owner |
| --- | --- | --- |
| Rename | Yes | Yes |
| Add a member of the workspace to a closed project | Yes | Yes |
| Leave a closed project | Yes | Yes |
| Remove another person | No | Yes |
| Open, close, archive, and unarchive | No | Yes |

- In an open project, each member is a person in the project.
- The project records its creator. An existing project has no creator, so admins and owners manage its access.
- A creator who left the project or the workspace has no right on it.
- Closing a project puts its creator and the person who closes it in the list. Opening a project keeps the list for the next time.
- Only a person changes the access and the list. A key does not, whatever its capabilities are.
- A key with `project:manage` creates, renames, archives, and unarchives the projects that it enters. Only an admin or an owner issues this key.
- Ownership of an artifact in a closed project goes only to a person who enters the project.
- A deactivated member stays in the list but does not enter. The person enters again after a reactivation.
- Each change of the access and of the list is an action in the audit record, with the person who made it.

### API

| Request | Result |
| --- | --- |
| `POST /api/v1/projects` with `{"name", "access"}` | Creates the project. Without `access`, it is `open`. |
| `GET /api/v1/projects/:projectId/access` | The access, the number of public links (`publicLinks`), and what the caller can do: `manages`, and `mayClose`, which is false for the default project. |
| `PUT /api/v1/projects/:projectId/access` with `{"access"}` | Opens or closes the project. |
| `GET /api/v1/projects/:projectId/people` | The people in the list, with their names. `active` is false for a deactivated member. |
| `POST /api/v1/projects/:projectId/people/find` with `{"text"}` | At most 10 active members outside the list whose name or email has the text, with both. The text has 2 characters or more. Only a person with a login gets an answer. |
| `PUT /api/v1/projects/:projectId/people/:memberId` | Adds a person. The answer for an open project is `PROJECT_CONFLICT`. |
| `DELETE /api/v1/projects/:projectId/people/:memberId` | Removes a person. A person removes themself to leave. |

The MCP tool `project_create` accepts `access`, and the projects of `project_list` have it. No tool changes the list, because a key does not.

## Levels of an artifact

| Interface | API value | Who reads it |
| --- | --- | --- |
| **Only me** | `restricted` | The owner of the artifact, admins, and owners of the workspace |
| **Project** (default) | `account_required` | Each person who enters the project |
| **Public** | `public_link` | Each person with the link |

- The API values do not change.
- For another person than its owner, the interface names the first level **Only the owner**.
- The rule of the project comes first. The owner of an **Only me** artifact who leaves a closed project does not see it.
- A public link in a closed project opens only that artifact. It shows no name of the project, no list, and no other artifact.
- Before a person closes a project, the interface shows the number of its public links. The links stay open.

## Interface

- The list of projects shows the active projects and a mark on a closed project. It has a search by name. Archived projects are in a separate list.
- A project has no type. The interface does not ask if it is a work or an area.
- The settings of a project have the access and the list of people. They say that only these people, admins, and owners enter.
- **New project** is visible only to a person whom the server lets create one.
- Folders stay as [the agent tools spec](./agent-tools-spec.md) and `AGT-006` define them. A folder is optional and has no access rule. Each person in the project can use it, and a person who cannot enter a closed project does not see its folders.
- Each text exists in English, Portuguese, and Spanish.

## Many workspaces in one process

This part is only for the hosted service, on Postgres. Without its configuration, the server is a standalone installation and does not change.

### Address

- Each workspace has one address, such as `acme.example.com`. The name has 3 to 40 lowercase letters, digits, and hyphens. It starts and ends with a letter or a digit. A list keeps names such as `www`, `app`, and `api` for the service.
- The host of the request selects the workspace, through the catalog. No header, query, body, path, or token selects it.
- An unknown host gives one fixed answer without data. A host outside the two domains of the service, such as the IP address of a container, gives only the health and the readiness of the process.
- An operator creates, removes, and restores a workspace with a command until the sign-up exists. A removal closes the address and the pages. The service deletes the data after the [retention time](#deletion-of-data).
- A credential of one workspace is an unknown credential in another.
- The address of MCP is `/mcp` on the host of the workspace. A token is valid only for that host.

### Published pages

- All workspaces can use one content domain. A trusted record gives the workspace of a content token.
- An unknown token and a token of a removed workspace have the same answer.
- The current rules of the content host do not change.

### Shared work

- All workspaces use one pool of connections with a fixed maximum.
- Background work, such as the cleanup of uploads, runs for each workspace that has work. A failure in one does not stop the others.
- A failure at the start of one workspace does not stop the process.

### Second barrier

- Each table with `installation_id` has row-level security. The policy compares the column with a value that the server sets for each transaction.
- A query without this value returns no row and changes no row.
- The database role of the server does not own the tables and cannot bypass the policies. Migrations use another role.
- The service does not start with a role that Postgres does not limit, with a table that has no policy, or without the rights on a table.
- The value ends with its transaction, so the next user of the connection does not get it.
- The service needs a few reads before it knows the workspace, such as the workspace of a content token and the workspaces of an account. Each one is a function of the database that gives only this result. The role of the server can run the functions but not change them.
- The tables `workspaces` and `workspace_entry_codes` belong to the service. Without a value, the service reads and changes them. With a value, a transaction uses only the row of its workspace.
- The tables of the accounts have no `installation_id`, so this barrier does not apply to them.
- The owner of the tables has no limit. A standalone installation can use one role for its migrations and its server.
- The filters of the repositories stay. The policy does not replace them.

## Accounts

- An account has one verified email address and one or more logins. A person with an unverified address gets no account.
- An account can belong to many workspaces, with a different role in each.
- A person who signs up without an invitation creates one workspace, becomes its owner, and gets the project **General**.
- A person who accepts an invitation goes directly to that workspace. The service creates no other workspace.
- The operator opens or closes the sign-up. It is closed by default. An account creates a maximum of 5 workspaces.
- The first login with a verified address creates the account. A login of another provider with the same verified address joins the account. Another login of the same provider with this address is refused.
- The creation of a workspace is one transaction with its project General and its owner. A person who sends the form again gets the same workspace.
- Only the host of the accounts uses the login provider, so the provider has one redirect address for all workspaces.
- An account enters each workspace that has its address as an active member. The workspace keeps its rules of admission.
- The list of workspaces shows only the workspaces of the account. A workspace that the person cannot enter gives the answer of an unknown one after the login.

### Change of workspace

- Each workspace has its own session, and its cookie is valid only for its host.
- The account host gives a code that works once, for a maximum of 60 seconds, for one account and one workspace host. The workspace changes it for its own session.
- The change does not ask for the login again. The server checks the membership at each change.
- The session of a workspace depends on the session of the account that gave the code. It does not live longer, and the end of the account session removes it.
- `GET /api/v1/workspaces` gives the list of the menu to a person with a login. A key gets no list, and a standalone installation does not have this route.
- The switcher is visible only with two or more workspaces. A person with one workspace sees its name there.
- A sign-out ends the session of the account and of each workspace in that browser.

### Invitations

- An admin or an owner invites one email address as Member or Admin. An owner can change the role later.
- An invitation is valid for 7 days and works once. The server stores only a digest of its secret.
- The verified address of the account must be the address of the invitation. A forwarded invitation gives no access.
- An admin can cancel an invitation. A person who already belongs to the workspace gets no second membership.
- The answer to the person who invites does not tell if the address already has an account.
- The person who invites gets a link and sends it. The service sends no email. The link is visible one time.
- The person accepts with a button, after the login. A link that somebody opens does not add a member by itself.
- A new invitation of the same address replaces the last one. A workspace has a maximum of 100 invitations that wait.
- An invitation ends when the person who sent it is no longer an active admin or owner.
- A person in the list of people gets no invitation. An admin activates a person who was deactivated.
- Only a login manages the invitations. An API key does not.
- The secret leaves the address of the page at the first request. A cookie of the account host keeps it for a maximum of 1 hour, so the login provider and the stored login attempt do not get it.

### Reports of public pages

- Each public link of the service opens in the [public viewer](./artifact-runtime-spec.md#public-viewer), with the link **Report this page** below the page.
- The form at `account.<domain>/report` needs no account and has no script. It asks for the address, the reason, and a text of a maximum of 2,000 characters. The email of the visitor is optional.
- The answer for a private page is the answer for a page that does not exist. Another site cannot send the form.
- One page keeps a maximum of 20 open reports, and one workspace a maximum of 1,000.
- The admins and owners of the workspace read the reports with a login: `GET /api/v1/public-link-reports`. They dismiss one with `POST /api/v1/public-link-reports/:id/dismiss`. An API key does neither. These answers do not have the email of the visitor.
- The operator reads the reports of all workspaces with the email of the visitor, and blocks a public link. An admin of the workspace cannot end this block.

[Decision 0069](./decisions/0069-control-of-public-links.md) has the reasons, the block, and the public pages of a deactivated person.

### Deletion of data

- An owner deletes a workspace at the account host and writes its address name to confirm. It closes at once. A member, an admin, and a person of another workspace get the page of an unknown address.
- The service deletes the rows, the files, and the name of a removed workspace after the retention time of the operator, 30 days without a value, and a minimum of 10 minutes after the removal. The operator can restore the workspace until then, or delete it with a command.
- After the deletion starts, nobody can restore the workspace. A deletion that stops continues at the next cleanup.
- A person deletes the account and writes the email to confirm. One transaction deletes the account, the sessions, the memberships, the keys, the private artifacts, and the personal records in each workspace.
- The shared work stays without the name and the email of the person, and the public links of the person close.
- The only owner of an active workspace cannot delete the account.

[Decision 0071](./decisions/0071-deletion-of-data.md) has the reasons and the limits.

### Quotas and limits

- A workspace has a quota for the size and the number of its stored files. An upload plan reserves its space before the first byte. The server refuses a plan above the quota.
- The service limits the requests of one minute: of one person, of one network address without a login, of one address that starts logins or sends wrong keys, and of one workspace.
- A refused request gets HTTP 429 with the time to wait, before it uses the database of the workspace.
- One workspace uses at most half of the database connections of a process, so slow requests of one workspace leave connections for the others.
- The operator sets one value of each limit for all workspaces.

[Decision 0072](./decisions/0072-quotas-and-request-limits.md) has the reasons and the limits.

## Order of the pull requests

| Plan PR | Content | Requirements |
| --- | --- | --- |
| 43 | Owner, Admin, and Member, and projects of members | `ROL-001`, `ROL-002` |
| 44 | Closed projects on the server | `PRJ-005`, `PRJ-006`, `PRJ-007`, `PRJ-008` |
| 45 | Closed projects on the screen | `PRJ-009`, `PRJ-010` |
| 46 | Many workspaces in one process | `WSP-001`, `WSP-002`, `WSP-003`, `WSP-008` |
| 47 | Account and sign-up | `WSP-005` |
| 48 | Change of workspace | `WSP-006` |
| 49 | Second barrier in the database | `WSP-004` |
| 50 | Invitations | `WSP-007` |
| 51 | Control of public links | `AUTH-046`, `AUTH-047`, `WSP-009` |
| 52 | Deletion of data | `OPS-013`, `WSP-010`, `WSP-011` |
| 53 | Quotas and limits | `OPS-014`, `OPS-015`, `WSP-012` |

## Conformance

The [conformance ledger](./conformance.yml) has the normal test and the hostile test of each requirement.
