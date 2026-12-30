# 0072: Quotas and request limits

**Status:** Accepted and implemented
**Date:** December 30, 2026

Adds OPS-014, OPS-015, and WSP-012. Amends
[decision 0062](./0062-workspaces-roles-and-closed-projects.md). HOST-001 and HOST-002 of the
original product stay out of the scope.

[Decision 0076](./0076-open-and-commercial-parts.md) moved the parts for many workspaces to another
repository, with their requirements: WSP-001 through WSP-007 and WSP-009 through WSP-012.

## Context

The server limited only the documents and the uploaded files of a page. It accepted published
files, upload plans, requests, logins, and wrong API keys without a limit. In a service for many
customers, one customer or one visitor could fill the storage or use all database connections.

## Decision

### Stored files

- A workspace has a quota of 10 GiB and of 500,000 files in all its versions. The operator changes
  both values for all workspaces. A standalone installation has no quota without a setting,
  because one operator owns all its data.
- The size counts each stored fingerprint one time, as the store does. It includes published
  files, uploaded files of pages, private generators, and the files of open upload plans.
- An upload plan is its own reservation. The server saves the plan, reads the use, and removes the
  plan if the use is above the quota. Two plans at the same time then see each other, without a
  lock. Both can get a refusal when only one has space.
- The staged copies of a finished upload stay for one hour, so the plans of this time also stay
  together below the quota.
- A text publication and a generator have no plan. The server checks them before it stores their
  bytes. Such changes at the same time can exceed the quota by their own size, at most 1 MiB for
  a text and 10 MiB for a generator.
- A deleted artifact uses its space until the removal of its data. If not, a customer could
  publish and delete without an end.
- The largest published file has 5 GiB, because S3 accepts no larger object in one write.

### Requests

- Four numbers apply to one minute: 1,200 of one person, 3,000 of one address without a valid
  login, 120 logins or refused keys of one address, and 12,000 of one workspace.
- A used request comes back after its part of the minute, so a person does not wait for the start
  of the next minute.
- Only a credential that the server accepted gives a person their own number. An invented key or
  cookie counts for its address.
- One wrong key that arrives again and again has its own number. So an agent with an old key does
  not stop the other people of its office.
- An IPv6 address counts with its network of 64 bits, because one customer has the complete network.
- The operator sets the number of proxies. The server reads only the entry of `X-Forwarded-For`
  that the first of these proxies wrote.
- The numbers are in the memory of each process. With more processes the real limit is larger, at
  most the number multiplied by the processes.
- The limits are on in the workspace service and off in a standalone installation.

### Database connections

- One workspace uses at most half of the connections of a process at the same time. The other
  transactions of this workspace wait for their turn.

## Consequences

- Each upload plan and each text publication reads the use of the storage. The number of files in
  the quota also limits the time of this read.
- People behind one address share the numbers for logins and for visitors.
- A customer who needs more space than the others does not have it yet. The plans of the customers
  come with the next change.
- The interface shows no use of the storage. The refusal says how much space a change needs.

## Rejected alternatives

### Counters in the database

Each request would write a row before its own work. The limit would cost more than most requests,
and an attack would still reach the database.

### Limits only in the proxy

A proxy does not know the person behind a key, or the workspace of a content host. The operator
can still add a limit there.

### A counter of the used space in one row

All publications of a workspace would wait for this row, and an error in one trigger would make
the value wrong without a sign.
