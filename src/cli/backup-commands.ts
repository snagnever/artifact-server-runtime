import {type Command, InvalidArgumentError} from "commander";
import {Cause, Effect, Layer, ManagedRuntime, Schedule} from "effect";

import {Backups, type BackupSummary} from "../lifecycle/backup.js";
import {
  type BackupRuntimeConfiguration,
  parseBackupConfiguration,
} from "../lifecycle/runtime-configuration.js";
import {otlpLayer, structuredLoggingLayer} from
  "../observability/application-observability.js";
import {
  announceBackgroundWork,
  observeBackgroundWork,
  observeLastSuccess,
} from "../observability/background-work-metrics.js";
import {processMetricsLayer} from "../observability/process-metrics.js";
import {PostgresDatabase} from "../storage/postgres-database.js";
import {runCliEffect} from "./run-cli-effect.js";
import {waitForProcessSignal} from "./wait-for-process-signal.js";

/** How often the schedule looks at the age of the newest backup. */
const scheduleCheckMilliseconds = 5 * 60_000;

/** Register the commands that copy and restore Postgres with its files. */
export function configureBackupCommands(
  program: Command,
  productVersion: string,
): void {
  const backup = program
    .command("backup")
    .description("Make and restore backups of Postgres and object storage. Run these commands with the owner of the tables.");
  backup
    .command("start")
    .description("Make a backup at each interval until the process stops.")
    .action(() => startSchedule(productVersion));
  backup
    .command("create")
    .description("Make one backup now, and remove the backups after the retention time.")
    .action(() => withBackups(productVersion, async (backups, {retentionDays}) => {
      const created = await backups.create({now: new Date(), retentionDays});
      if (created.damagedFiles.length > 0) process.exitCode = 1;
      return created;
    }));
  backup
    .command("list")
    .description("List each backup. The newest one is the last.")
    .action(() => withBackups(productVersion, (backups) => backups.list()));
  backup
    .command("check")
    .description("Fail if the newest backup is too old, or if a file is absent from it.")
    .option("--max-age-hours <hours>", "greatest age of the newest backup", parseHours, 26)
    .action((options: {readonly maxAgeHours: number}) =>
      withBackups(productVersion, async (backups) => {
        const newest = await backups.newest();
        const current = newest !== null && newest.damagedFiles.length === 0 &&
          ageOf(newest) <= options.maxAgeHours * 3_600_000;
        if (!current) process.exitCode = 1;
        return {current, newest};
      }));
  backup
    .command("verify [id]")
    .description("Read each byte of a backup and compare it. The default is the newest backup.")
    .action((id: string | undefined) =>
      withBackups(productVersion, async (backups) => {
        const verified = await backups.verify(id ?? null);
        if (verified.damagedBlobs.length > 0) process.exitCode = 1;
        return verified;
      }));
  backup
    .command("restore [id]")
    .description("Write a backup into an empty database, and copy its files back. The default is the newest backup.")
    .action((id: string | undefined) =>
      withBackups(productVersion, (backups) => backups.restore(id ?? null)));
}

const ageOf = ({createdAt}: BackupSummary) => Date.now() - Date.parse(createdAt);

function parseHours(value: string): number {
  const hours = Number(value);
  if (!Number.isFinite(hours) || hours <= 0) {
    throw new InvalidArgumentError("The age must be more than 0 hours.");
  }
  return hours;
}

/** Make a backup when the newest one is older than the interval. */
async function startSchedule(productVersion: string): Promise<void> {
  const {backups, close, configuration} = await openBackups(productVersion);
  const runtime = ManagedRuntime.make(
    Layer.mergeAll(processMetricsLayer(), otlpLayer({
      deploymentMode: "backup",
      installationId: configuration.name,
      serviceVersion: productVersion,
    })).pipe(Layer.provideMerge(structuredLoggingLayer)),
  );
  const pass = Effect.gen(function*() {
    const newest = yield* Effect.tryPromise(() => backups.newest());
    if (newest !== null) {
      if (newest.damagedFiles.length === 0) {
        yield* observeLastSuccess("backup", new Date(newest.createdAt));
      }
      if (ageOf(newest) < configuration.intervalMilliseconds) return;
    }
    const {damagedFiles, ...created} = yield* Effect.tryPromise(() => backups.create({
      now: new Date(),
      retentionDays: configuration.retentionDays,
    }));
    if (damagedFiles.length === 0) {
      yield* observeBackgroundWork("backup", "succeeded", new Date(created.createdAt));
      yield* Effect.logInfo("backup.completed").pipe(Effect.annotateLogs({...created}));
      return;
    }
    yield* observeBackgroundWork("backup", "failed");
    yield* Effect.logError("The backup does not have all files.").pipe(
      Effect.annotateLogs({damaged_files: damagedFiles.slice(0, 20), id: created.id}),
    );
  }).pipe(Effect.catchCause((cause) => Effect.gen(function*() {
    yield* observeBackgroundWork("backup", "failed");
    yield* Effect.logError("The backup failed.").pipe(
      Effect.annotateLogs({failure: Cause.pretty(cause)}),
    );
  })));
  runtime.runFork(announceBackgroundWork("backup").pipe(
    Effect.andThen(Effect.repeat(pass, Schedule.spaced(scheduleCheckMilliseconds))),
  ));
  // A backup that did not end has no description, so nothing uses its parts.
  await waitForProcessSignal(async () => {
    await runtime.dispose();
    await close();
  });
}

/** Use the backups of the configured service, and print the result. */
async function withBackups<Result>(
  productVersion: string,
  use: (backups: Backups, configuration: BackupRuntimeConfiguration) => Promise<Result>,
): Promise<void> {
  const {backups, close, configuration} = await openBackups(productVersion);
  try {
    console.log(JSON.stringify(await use(backups, configuration), null, 2));
  } finally {
    await close();
  }
}

async function openBackups(productVersion: string) {
  const configuration = await runCliEffect(parseBackupConfiguration(process.env));
  const database = await PostgresDatabase.open({
    applicationName: "artifact-server-backup",
    authentication: configuration.databaseAuthentication,
    maxConnections: 3,
    url: configuration.databaseUrl,
  }, "validate");
  const backups = new Backups({...configuration, database, productVersion});
  return {
    backups,
    close: async () => {
      await Promise.all([backups.close(), database.close()]);
    },
    configuration,
  };
}
