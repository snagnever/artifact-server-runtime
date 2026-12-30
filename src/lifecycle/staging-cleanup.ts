import {Config, ConfigProvider, Effect, Fiber, Schedule, Schema} from "effect";

import type {ApplicationRuntime} from
  "../application/application-runtime.js";
import {
  type DeletedDataRemovalReport,
  DeletedDataRemovalService,
} from "../application/deleted-data-removal.js";
import {
  ExpiredStagingCleanupService,
  type ExpiredStagingCleanupReport,
} from "../application/expired-staging-cleanup.js";
import {
  defaultDeletedDataRetentionDays,
  maximumDeletedDataRetentionDays,
} from "../core/deleted-data.js";
import {announceBackgroundWork, observeBackgroundWork} from
  "../observability/background-work-metrics.js";

const batchSizeSchema = Schema.NumberFromString.check(
  Schema.isInt(),
  Schema.isBetween({minimum: 1, maximum: 1_000}),
);
const concurrencySchema = Schema.NumberFromString.check(
  Schema.isInt(),
  Schema.isBetween({minimum: 1, maximum: 32}),
);
const durationSchema = Schema.NumberFromString.check(
  Schema.isInt(),
  Schema.isBetween({minimum: 1_000, maximum: 86_400_000}),
);

/**
 * `forever` keeps the deleted artifacts, as before the removal existed. Only
 * digits are a number here: a blank value must not mean an immediate removal.
 */
const retentionSchema = Schema.Union([
  Schema.Literal("forever"),
  Schema.String.check(Schema.isPattern(/^\d+$/u)).pipe(
    Schema.decodeTo(Schema.NumberFromString.check(
      Schema.isBetween({minimum: 0, maximum: maximumDeletedDataRetentionDays}),
    )),
  ),
]);

/** Deployment policy for bounded expired-staging cleanup. */
export interface StagingCleanupPolicy {
  readonly batchSize: number;
  readonly concurrency: number;
  /** How long a deleted artifact stays. Null keeps it for ever. */
  readonly deletedDataRetentionDays: number | null;
  readonly intervalMilliseconds: number;
  readonly schedule: "background" | "external";
  readonly settleDelayMilliseconds: number;
}

/** Conservative initial cleanup policy shared by every deployment adapter. */
export const defaultStagingCleanupPolicy: StagingCleanupPolicy = {
  batchSize: 100,
  concurrency: 4,
  deletedDataRetentionDays: defaultDeletedDataRetentionDays,
  intervalMilliseconds: 15 * 60 * 1_000,
  schedule: "background",
  settleDelayMilliseconds: 5 * 60 * 1_000,
};

const stagingCleanupConfig = Config.all({
  batchSize: Config.schema(
    batchSizeSchema,
    "ARTIFACT_SERVER_STAGING_CLEANUP_BATCH_SIZE",
  ).pipe(Config.withDefault(defaultStagingCleanupPolicy.batchSize)),
  concurrency: Config.schema(
    concurrencySchema,
    "ARTIFACT_SERVER_STAGING_CLEANUP_CONCURRENCY",
  ).pipe(Config.withDefault(defaultStagingCleanupPolicy.concurrency)),
  deletedDataRetentionDays: Config.schema(
    retentionSchema,
    "ARTIFACT_SERVER_DELETED_DATA_RETENTION_DAYS",
  ).pipe(
    Config.map((days) => days === "forever" ? null : days),
    Config.withDefault(defaultStagingCleanupPolicy.deletedDataRetentionDays),
  ),
  intervalMilliseconds: Config.schema(
    durationSchema,
    "ARTIFACT_SERVER_STAGING_CLEANUP_INTERVAL_MS",
  ).pipe(Config.withDefault(defaultStagingCleanupPolicy.intervalMilliseconds)),
  schedule: Config.schema(
    Schema.Literals(["background", "external"]),
    "ARTIFACT_SERVER_STAGING_CLEANUP_SCHEDULE",
  ).pipe(Config.withDefault(defaultStagingCleanupPolicy.schedule)),
  settleDelayMilliseconds: Config.schema(
    durationSchema,
    "ARTIFACT_SERVER_STAGING_CLEANUP_SETTLE_DELAY_MS",
  ).pipe(Config.withDefault(defaultStagingCleanupPolicy.settleDelayMilliseconds)),
});

/** Parse cleanup policy through Effect Config using one explicit environment. */
export function loadStagingCleanupPolicy(
  environment: NodeJS.ProcessEnv,
) {
  return stagingCleanupConfig.parse(
    ConfigProvider.fromEnvRecord(environment),
  );
}

/** The result of one cleanup pass: the expired uploads and the deleted data. */
export interface CleanupReport extends ExpiredStagingCleanupReport {
  readonly deletedData: DeletedDataRemovalReport;
}

/** Remove expired uploads first, because a removed artifact can leave some. */
export const cleanupPass = Effect.fn("cleanupPass")(function*(limit: number) {
  const uploads = yield* ExpiredStagingCleanupService.use((cleanup) =>
    cleanup.runPass({limit}));
  const deletedData = yield* DeletedDataRemovalService.use((removal) =>
    removal.runPass({limit}));
  const report: CleanupReport = {...uploads, deletedData};
  return report;
});

/** Run one bounded cleanup pass through the shared application services. */
export function runStagingCleanupPass(
  runtime: ApplicationRuntime,
  limit: number,
): Promise<CleanupReport> {
  return runtime.runPromise(cleanupPass(limit));
}

/** Start the direct-process cleanup loop and return an interruptible close hook. */
export function startStagingCleanupSchedule(
  runtime: ApplicationRuntime,
  policy: StagingCleanupPolicy,
): () => Promise<void> {
  const pass = cleanupPass(policy.batchSize).pipe(
    Effect.flatMap(({deletedData, failed}) =>
      observeBackgroundWork(
        "cleanup",
        failed + deletedData.failed === 0 ? "succeeded" : "failed",
      )),
    Effect.catch((error) =>
      Effect.logError("Cleanup pass failed.").pipe(
        Effect.annotateLogs({cleanup_failure: error._tag}),
        Effect.andThen(observeBackgroundWork("cleanup", "failed")),
      )),
  );
  const fiber = runtime.runFork(announceBackgroundWork("cleanup").pipe(
    Effect.andThen(Effect.repeat(pass, Schedule.spaced(policy.intervalMilliseconds))),
  ));
  return () => runtime.runPromise(Fiber.interrupt(fiber));
}
