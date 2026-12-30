# Operate an installation

This guide is for an installation with PostgreSQL and object storage. It has three parts: the automatic backup, the monitoring, and the load test. Do them before you open an installation to other people.

For the direct local server and for Compact Compose, which use SQLite, see the [backup procedure of Compose](../packaging/compose/README.md).

## Make automatic backups

One backup has all rows of the database and all files that these rows name. It is a copy that Artifact Server can read again without the tools of your provider.

### Prepare the storage

Create a second bucket for the backups. Use another account or another region if you can. The command refuses the bucket of the files.

A backup has the same private data as the database. Give access to the bucket only to the process of the backup and to the people who restore. Turn on the versions or the object lock of the bucket if you want protection against a person or a program that deletes the backups.

The settings of the second bucket have the prefix `ARTIFACT_SERVER_BACKUP_`, and the same names as the settings of the first bucket:

| Variable | Meaning |
| --- | --- |
| `ARTIFACT_SERVER_BACKUP_OBJECT_STORAGE_PROVIDER` | `s3`, `gcs`, or `azure-blob`. The default is `s3`. |
| `ARTIFACT_SERVER_BACKUP_S3_BUCKET`, `ARTIFACT_SERVER_BACKUP_S3_REGION`, and the other names of the provider | The second bucket and its credentials. The command does not use the credentials of the first bucket for it. |
| `ARTIFACT_SERVER_BACKUP_INTERVAL_HOURS` | The time between two backups. The default is 24. |
| `ARTIFACT_SERVER_BACKUP_RETENTION_DAYS` | The time to keep a backup. The default is 30. The newest backup always stays. |

The commands also need the settings of the database, of the first bucket, and `ARTIFACT_SERVER_INSTALLATION_ID`. The database role must own the tables. The backups of two installations with different IDs can use the same bucket.

### Start the schedule

Run one more process with the same image as the server:

```sh
artifactserver backup start
```

It looks at the newest backup every five minutes, and it makes a backup if the newest one is older than the interval. The server can work at the same time. A process that stops during a backup leaves no partial backup in the list. After a failure, the process tries again after five minutes.

If your platform has its own schedule, run `artifactserver backup create` there instead.

A backup copies only the files that no earlier backup has. It reads the rows in one transaction. A test with 500,000 rows and one local database took four seconds for this step.

### Look at the backups

```sh
artifactserver backup list
artifactserver backup check --max-age-hours 26
artifactserver backup verify
```

`check` ends with an error if the newest backup is too old, or if a file was absent from the storage. `verify` reads each byte of a backup and compares it with its fingerprint, so it can take a long time. Both commands only read, so you can run them at any time.

If `damagedFiles` in the result is not empty, the storage of the installation lost these files. The backup has all other data.

### Restore a backup

Do this procedure one time before you open the installation, and again after each change of the database or the storage. Use a separate database and bucket for such a test.

1. Stop the server and the backup process.
2. Create an empty PostgreSQL database. Set `ARTIFACT_SERVER_DATABASE_URL` to it.
3. Set the first bucket. It can be a new bucket, or the old one if it still has files. The command writes only the files that the bucket does not have.
4. Use the version of Artifact Server that made the backup. `backup list` shows its schema version, and the command names the version if it is not the same.
5. Create the tables, and restore the newest backup. To restore an older one, add its ID.

   ```sh
   artifactserver migrate apply
   artifactserver backup restore
   ```

6. Start the server. Open one page and one older version of it. Then start the backup process.

The command refuses a database that has rows, so it cannot replace the data of an installation. If a file cannot be copied, no row changes, and you can run the command again. All rows go into the database in one transaction, and PostgreSQL checks each reference between them.

### What a backup does not have

- The settings, the secrets, and the DNS records. Keep them in your own secret storage.
- Uploads that were not complete. The person sends the file again.
- The Git history in Cloudflare Artifacts.

A deleted artifact stays in the older backups until the retention time removes them. After a restore, data that somebody deleted after the backup is there again. Delete it again.

## Monitor the installation

### Check from outside

Let a monitor of another provider request `/ready` each minute. The answer is HTTP 200 only if the process can use the database and the storage. This check also finds a failure of the network, of DNS, and of the certificate, which the process cannot see.

### Collect the metrics

Each process sends OpenTelemetry metrics over HTTP. The standard variables turn them on:

```sh
OTEL_METRICS_EXPORTER=otlp
OTEL_EXPORTER_OTLP_METRICS_ENDPOINT=http://127.0.0.1:9090/api/v1/otlp/v1/metrics
```

Set them for the server and for the backup process. A provider that accepts OpenTelemetry also works. The logs are JSON lines on the standard output. They contain no credential and no content of a page.

[`packaging/monitoring`](../packaging/monitoring) has a Prometheus with the alert rules:

```sh
cd packaging/monitoring
docker compose up --detach
```

Its port is open only on the same host, because Prometheus has no login. Add the address of your [Alertmanager](https://prometheus.io/docs/alerting/latest/alertmanager/) to `prometheus.yaml`. Without it, the alerts are visible in Prometheus, but nobody gets a message.

| Metric in Prometheus | Meaning |
| --- | --- |
| `artifact_server_http_requests_total` | Completed requests, with the route and the status. |
| `artifact_server_http_request_duration_milliseconds` | Time of the requests, as a histogram. |
| `artifact_server_background_work_total` | Passes of the cleanup and of the backup, with the outcome. |
| `artifact_server_background_work_last_success_seconds` | Time of the last complete cleanup and of the newest complete backup. |
| `artifact_server_process_memory_bytes` | Memory of the process. |
| `artifact_server_event_loop_delay_seconds` | Time that work waits for the processor, 99th percentile. |

### Act on an alert

| Alert | What to do |
| --- | --- |
| `ArtifactServerStopped` | Look at the state and the last log lines of the server process. |
| `ArtifactServerErrors` | Search the logs for `http_status` from 500. Then request `/ready`, which names the part that does not answer. |
| `ArtifactServerSlow` | Compare the load of the database with its limits. Then compare the number of requests with the load test. |
| `ArtifactServerEventLoopDelay` | Give the process more processor time, or add one more process. |
| `ArtifactServerMemory` | Compare the memory with the limit of the container. If it does not fall after the load, restart the process and keep the logs. |
| `ArtifactServerCleanupFails` | Search the logs for `Cleanup pass failed.` and for `removal_failed`. Deleted data stays in the storage until this work is complete. |
| `ArtifactServerBackupTooOld` | Run `artifactserver backup create` and read its message. If you change the interval, also change the 26 hours of this rule. |
| `ArtifactServerBackupStopped` | Start the backup process again. Remove this rule if another schedule runs `backup create`. |
| `ArtifactServerBackupFails` | Search the logs of the backup process for `The backup failed.` or `The backup does not have all files.` |

The limits in the rules are a start. Change them after you know the usual values of your installation.

## Do a load test

The load test simulates people who use the installation at the same time. They list artifacts, open pages, read and write comments, and publish. Run it from a clone of the repository, on another computer than the server:

```sh
export ARTIFACT_SERVER_LOAD_TEST_API_KEYS=as_key_...
pnpm install --frozen-lockfile
pnpm perf:load --origin https://artifacts.example.com --project <project-id> --people 100 --minutes 10
```

Create a project for the test and an API key first. The test writes only into this project, and it deletes its pages at the end. The deleted pages use storage until the cleanup removes them.

The result has the time and the failures of each action. The command ends with an error if the p95 of an action is above 1,000 ms (`--max-p95-ms`) or if more than 1% of the actions fail (`--max-failure-rate`).

- Start with the number of people that you expect. Then double it until the command ends with an error. The last good number is the capacity.
- Look at the memory, the event loop, and the database connections during the test.
- If the [request limits](./deployment.md#limit-stored-files-and-requests) are on, use one key for each 30 people. `HTTP 429` in the result shows that a limit stopped the test and not the capacity.
- `--connect-to http://127.0.0.1:8787` sends the requests directly to one process, without the proxy and DNS.

Do the test on the real installation. The database, the storage, and the network of a provider have other times than a local computer.
