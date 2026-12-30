# 0078: Automatic backup, monitoring, and load test

**Status:** Accepted and implemented
**Date:** December 30, 2026

Adds OPS-016 and OPS-017.

## Context

An installation with Postgres and object storage had only the backup tools of its provider. The
operator had to keep the database and the files together, and no test showed that a restore
works. The server exported the number and the time of the requests, but no document explained it,
and nothing showed that the background work stopped. The load test used only a local server that
it started itself.

## Decision

### Backup

- The product makes its own backup, because the installations use many providers. The tools of a
  provider stay useful as a second protection.
- A second process makes the backup, with the role that owns the tables. The server then needs no
  access to the backups.
- The rows come from one read-only transaction, so they belong together. The code reads the list
  of the tables from Postgres. A new table is in the backup without a change of the code.
- The rows are compressed JSON in parts of about 8 MB. Postgres writes and reads the values, so
  no code of the product translates a type.
- Each part and each file is a blob with its fingerprint as its name. A backup copies only the
  blobs that the bucket does not have. The description of the backup comes last, so an incomplete
  backup is not visible.
- The service can delete a file between the read of the rows and the copy of the file. The backup
  then reads the rows again. If the database still names the file, the storage lost it: the backup
  continues, names the file, and counts as failed.
- After 30 days a backup leaves, and then each blob that no other backup names. The newest backup
  always stays. An advisory lock lets one process make or remove backups.
- A restore needs an empty database with the same schema version. It removes the references
  between the tables, writes all rows in one transaction, and adds the references again. Postgres
  then checks each row.

### Monitoring

- New metrics show the background work, the memory, and the delay of the event loop. The time of
  the last success is a value of its own, because work that stopped sends no failure.
- Each process has its own `service.instance.id`. Before, two processes of one installation wrote
  to the same series.
- `packaging/monitoring` has a Prometheus that receives the metrics directly, and the alert rules.
  A test compares the rules with the exported names and with the guide.

### Load test

- `pnpm perf:load` simulates people against a running installation through its public API. It
  writes only into one project and deletes its pages at the end.

## Consequences

- A backup has the private data of the installation, and a deleted artifact stays in it until the
  retention time ends.
- An installation needs a second bucket and one more process.
- The complete path has tests with Postgres and an S3-compatible provider. No live installation
  used it. The load test ran only against a local installation: one process, 300 people, 252
  requests each second, a backup at the same time, no failure, and a p95 below 100 ms.
- The direct local server and Compact Compose keep their manual procedure.
- The metrics have no value for the Postgres connections. The operator uses the monitoring of the
  database.
