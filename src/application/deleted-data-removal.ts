import {Context, DateTime, Duration, Effect, Layer, Result} from "effect";

import type {ArtifactRepositoryFailure, BlobStorageFailure} from "../core/errors.js";
import {
  type BlobRemovalClaim,
  deletedBefore,
  type DeletedDataRepository,
} from "../core/deleted-data.js";
import type {ApplicationClock} from "./application-clock.js";

type Repository<Failure> = {
  readonly [Name in Exclude<
    keyof DeletedDataRepository,
    "endBlobRemoval" | "findBlobRemoval"
  >]: (
    ...values: Parameters<DeletedDataRepository[Name]>
  ) => Effect.Effect<Awaited<ReturnType<DeletedDataRepository[Name]>>, Failure>;
};

export interface DeletedDataRemovalDependencies {
  readonly blobs: {
    readonly remove: (fingerprint: string) => Effect.Effect<void, BlobStorageFailure>;
  };
  readonly clock: ApplicationClock;
  readonly concurrency: number;
  readonly repository: Repository<ArtifactRepositoryFailure>;
  /** Null keeps the deleted artifacts for ever. */
  readonly retentionDays: number | null;
}

/** Bounded outcome of one removal pass. */
export interface DeletedDataRemovalReport {
  readonly artifacts: number;
  readonly failed: number;
  readonly files: number;
}

interface DeletedDataRemovalOperations {
  readonly runPass: (command: {
    readonly limit: number;
  }) => Effect.Effect<DeletedDataRemovalReport, ArtifactRepositoryFailure>;
}

/** After this time, another process can continue the removal of a stopped one. */
const staleClaim = Duration.minutes(10);
/** A removal request ends long before another process can take its claim. */
const removalDeadline = Duration.minutes(1);
/** A publication that started before the removal ends long before this time. */
const fingerprintLifetime = Duration.days(1);
/** A Cloudflare Worker has a limit of requests, so one pass is bounded. */
const maximumClaimsPerPass = 4;

/**
 * Removes deleted artifacts after their waiting time, and the stored files
 * that no record names.
 */
export class DeletedDataRemovalService extends Context.Service<
  DeletedDataRemovalService,
  DeletedDataRemovalOperations
>()("artifact-server/application/DeletedDataRemovalService") {
  static readonly layer = (
    dependencies: DeletedDataRemovalDependencies,
  ): Layer.Layer<DeletedDataRemovalService> =>
    Layer.succeed(
      DeletedDataRemovalService,
      makeDeletedDataRemovalService(dependencies),
    );
}

const before = (now: DateTime.Utc, duration: Duration.Duration) =>
  DateTime.formatIso(DateTime.subtractDuration(now, duration));

function makeDeletedDataRemovalService(
  {blobs, clock, concurrency, repository, retentionDays}: DeletedDataRemovalDependencies,
): DeletedDataRemovalOperations {
  const removeArtifacts = Effect.fn("DeletedDataRemovalService.removeArtifacts")(
    function*(limit: number) {
      const deleted = deletedBefore(DateTime.toDate(yield* clock.now), retentionDays);
      if (deleted === null) return [];
      const artifacts = yield* repository.listDeletedArtifacts(deleted, limit);
      return yield* Effect.forEach(
        artifacts,
        (artifactId) => repository.removeArtifact(artifactId).pipe(Effect.result),
        {concurrency: 1},
      );
    },
  );

  const removeFile = Effect.fn("DeletedDataRemovalService.removeFile")(
    function*(fingerprint: string, claimId: string) {
      yield* blobs.remove(fingerprint).pipe(Effect.timeout(removalDeadline));
      yield* repository.finishBlobRemoval(
        fingerprint,
        claimId,
        DateTime.formatIso(yield* clock.now),
      );
    },
  );

  const claim = Effect.fn("DeletedDataRemovalService.claim")(
    function*(limit: number): Effect.fn.Return<BlobRemovalClaim, ArtifactRepositoryFailure> {
      const now = yield* clock.now;
      return yield* repository.claimBlobs({
        claimedAt: DateTime.formatIso(now),
        limit,
        staleBefore: before(now, staleClaim),
      });
    },
  );

  const runPass = Effect.fn("DeletedDataRemovalService.runPass")(
    function*({limit}: {readonly limit: number}) {
      const artifacts = yield* removeArtifacts(limit);
      let files = 0;
      let failed = artifacts.filter(Result.isFailure).length;
      for (let round = 0; round < maximumClaimsPerPass; round += 1) {
        const {claimId, fingerprints} = yield* claim(limit);
        if (fingerprints.length === 0) break;
        const results = yield* Effect.forEach(
          fingerprints,
          (fingerprint) => removeFile(fingerprint, claimId).pipe(Effect.result),
          {concurrency},
        );
        const refused = results.filter(Result.isFailure).length;
        files += results.length - refused;
        failed += refused;
        // The store does not answer well, so the next pass tries again.
        if (refused > 0) break;
      }
      yield* repository.forgetRemovedBlobs(before(yield* clock.now, fingerprintLifetime));
      const report: DeletedDataRemovalReport = {
        artifacts: artifacts.filter(Result.isSuccess).length,
        failed,
        files,
      };
      yield* Effect.logInfo("Deleted data removal pass completed.").pipe(
        Effect.annotateLogs({
          removal_artifacts: report.artifacts,
          removal_failed: report.failed,
          removal_files: report.files,
        }),
      );
      return report;
    },
  );

  return DeletedDataRemovalService.of({runPass});
}
