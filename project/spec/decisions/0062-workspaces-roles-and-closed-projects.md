# 0062: Workspaces, three roles, and closed projects

**Status:** Accepted for specification. The three roles (ROL-001 and ROL-002), closed projects (PRJ-005 through PRJ-010), many workspaces in one process (WSP-001, WSP-002, WSP-003, and WSP-008), the second barrier in the database (WSP-004), the accounts with the sign-up (WSP-005), the change of workspace (WSP-006), and the invitations (WSP-007) are implemented. [Decision 0069](./0069-control-of-public-links.md) adds the reports of public pages.
**Date:** December 29, 2026

Adds ROL-001 and ROL-002, PRJ-005 through PRJ-010, and WSP-001 through WSP-008. Amends
PRJ-001, PRJ-003, AUTH-001, AUTH-002, AUTH-008, SCP-008, and ADM-002. Amends
[decision 0004](./0004-installation-identity-and-login.md),
[decision 0015](./0015-project-scoped-artifacts.md), and
[decision 0035](./0035-artifact-owner-and-restricted-access.md) where this record names them.
The contract is in the [workspace spec](../workspace-spec.md).

[Decision 0076](./0076-open-and-commercial-parts.md) moved the parts for many workspaces to another
repository, with their requirements: WSP-001 through WSP-007 and WSP-009 through WSP-012.

## Decision

1. The product has four levels: **User > Workspace > Project > Artifact**.
2. A workspace is the customer: a company, a team, or one person. It is one installation of
   today, with a name and an address. It is not a new level inside an installation.
3. A project is a group of artifacts for one purpose. It can be a work with an end, such as
   Review of the contract, or an area, such as Marketing. It is **open** or **closed**. A
   closed project has a list of people.
4. A person has one role in each workspace: **Owner**, **Admin**, or **Member**. There is no
   role in a project.
5. An artifact has three levels: **Only me**, **Project**, and **Public**.
6. One process can serve many workspaces from one Postgres database. A standalone
   installation stays the default and keeps one workspace.

## Why

The owner of this product wants a hosted service for many customers, with the model that is
the easiest to understand. The comparison covered nine products. Six of them use the name
workspace for the customer: Notion, Slack, Linear, Loom, Lovable, and ClickUp. Six of them have
at most one required level between the customer and the item. Figma puts a workspace below the
organization, but only in its Enterprise plan.

The installation already separates the data of a customer. In Postgres, 51 of 53 tables have
`installation_id`, and each installation has its own folder of files. A test with 100
installations in one process kept the data of two customers apart.

## Points that the product owner can still change

The owner of this product accepted the four levels and the three roles. These three points
follow from that model, and he can change each one before its implementation.

1. **One application for all customers, with one Postgres database.** The alternative is one
   application and one database for each customer. It needs almost no change in the product,
   but the cost and the work of an update grow with each customer.
2. **Owners and admins enter each closed project.** The alternative is that only owners enter.
   It protects an area such as Finance from an admin, but an owner must then solve each problem
   of access.
3. **Each member can create projects.** The alternative is that only admins create them. The
   server refuses a member today, but the interface shows **New project** to a member.

## Recorded decisions

### The installation is the workspace

An organization inside one installation would add a second boundary beside `installation_id`.
Each query and each access rule would need both. Decision 0015 rejected that option, and this
decision keeps the rejection. The accounts and the list of workspaces are in a catalog above
the installations. An installation does not read the catalog to decide access.

### A closed project, not two access lists

The first proposal had an access list on the workspace and one on the project. A person then
checked four rules to know who sees an artifact. Now there are three: the role, the project,
and the level of the artifact.

Decision 0035 rejected a member list for each project. It answered a request about one page,
and a list for each project was too much for that. A workspace with many projects has a different
need: many artifacts of one work or one area share the same readers. `restricted` stays for one artifact.

### The same gate

`ArtifactVisibilityService` applies the rule of a closed project. It is the one place that
gives an artifact to the other services, so a new route cannot show a closed project by
mistake. The reads of a project use the same rule.

### Public stays possible in a closed project

A person in a closed project can publish a page for the internet. The link works for everyone,
but the project, its lists, and its other artifacts stay hidden. Closing a project does not
close its public links, because a closed link breaks a page that other people already use. The
interface shows the number of public links before a person closes a project.

### Keys do not enter closed projects by themselves

A key of a person enters the closed projects that name this person. The key of an admin does
not carry the general access of the admin, as in decision 0035. A service key and the
installation token enter no closed project. A list of service keys for each project can come
later.

### No copy of a closed project in the Git history

The Git history is outside each check of the server. A closed project uses the rule that
decision 0035 has for a restricted artifact.

### The creator manages the access of a project

Each person in a project can rename it and add people. The creator, the admins, and the owners
can also close it, open it, archive it, and remove other people. Without this limit, one member
could close an open project and take it from the others. The creator is a recorded fact, not a
role.

### The first owner of an existing installation

The oldest active administrator becomes the owner, and the other administrators become admins.
An owner can name more owners. The groups of an identity provider give the roles Admin and
Member, and never Owner. An owner who is in a member group stays an owner: the group says who
belongs to the workspace, and only an owner decides who owns it.

The configured initial administrator is the first owner of a new installation. The operator of
the server writes this address, so the first owner does not depend on who signs in first.

### Folders stay, without an access rule

A folder is an optional group in a project, as today. It has no list of people and no level, so
it does not change who sees an artifact. The proposal first removed the folders from the
screen. The owner of this product kept them. An access rule for a folder needs its own
decision.

### One kind of project

A work with an end and an area with no end use the same project. The product does not ask a
person to select a type. A person archives a project when the work ends, and its artifacts stay
readable. A workspace can thus have many projects, so the list shows the active projects and
has a search.

### Room for another topology

The four levels are the minimum, and the product can add a level when customers need it. An
example is an area that groups projects. Such a level must be optional: a project without it
continues to work, and the IDs and the links of projects and artifacts do not change. It needs
its own decision.

### Only Postgres for many workspaces

Most tables of SQLite and D1 have no `installation_id`. They keep one workspace for each
database. Roles and closed projects work on each database.

## What it amends

- **PRJ-001 and AUTH-001:** still true for a standalone installation. A deployment with the
  catalog of WSP-001 has sign-up and a workspace switcher above the installations.
- **PRJ-003, SCP-008, AUTH-002, and AUTH-008:** a closed project (PRJ-005) is a documented
  exception to the access of each member.
- **ADM-002:** the project settings show the open and closed setting that the server applies.
- **Decision 0035:** `account_required` means each person who can enter the project. In an open
  project, this is still each member.

## Not part of this decision

- An access rule for a folder.
- A role that only reads, a guest from outside, and groups of people.
- Automatic admission by the domain of an email address in the hosted service.
- Another topology, such as an area that groups projects, or an organization with many
  workspaces. See [Room for another topology](#room-for-another-topology).
- Quotas, request limits, deletion of all data, and billing. HOST-001 and
  HOST-002 keep their status until their own pull requests.

## Rejected alternatives

### Account above workspace

It adds a level that does the same work. A person must then decide if Marketing is a workspace
or a project.

### One role in each project

It gives finer control, but each person has a different role in each place. No screen can then
answer in one line what a person can do.

### The name Space for a project

It describes an area such as Marketing, but not a work such as Review of the contract. Project
describes the two. In Portuguese, the word is also too near to workspace. The application, the
agent tools, and the CLI already use project.
