# Workspaces, roles, and closed projects

**Status:** The roles (ROL-001 and ROL-002), the closed projects (PRJ-005 through PRJ-010), and the standalone installation (WSP-008) are implemented. The [conformance ledger](./conformance.yml) has the status of each requirement.
**Owner:** Authorization and projects
**Companion documents:** [Decision 0062](./decisions/0062-workspaces-roles-and-closed-projects.md), [Decision 0035](./decisions/0035-artifact-owner-and-restricted-access.md), [Administration spec](./single-application-administration-spec.md), [Conformance ledger](./conformance.yml)

## Outcome

In a workspace, a person sees the open projects and the closed projects that name them. Three rules answer who can see an artifact: the role in the workspace, the access of the project, and the level of the artifact.

An installation is one workspace. The hosted service has many, with the same roles and projects.

## Terms

| Term | Meaning | In the code of today |
| --- | --- | --- |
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

The hosted service serves many workspaces from one process. It is a commercial product with its own repository, and this repository does not contain it. [Decision 0076](./decisions/0076-open-and-commercial-parts.md) has the reasons.

- An installation of this repository has one workspace, no sign-up, no catalog, and no switcher.
- The hosted service uses this repository as a library. It gives `WorkspaceAccess` to `createInstallationRuntime`, and then the interface shows the menu of workspaces, the invitations, and the reports of public pages. Without it, their routes do not exist.
- The setting `ARTIFACT_SERVER_WORKSPACES_ORIGIN` belongs to the hosted service. A server of this repository does not start with it.

## Conformance

The [conformance ledger](./conformance.yml) has the normal test and the hostile test of each requirement.
