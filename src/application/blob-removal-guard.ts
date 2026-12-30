import {Duration, Effect, Schedule} from "effect";

import {removedBlobMessage} from "../core/deleted-data.js";
import {BlobStorageFailure} from "../core/errors.js";
import type {
  BlobStore,
  BlobWrite,
  StoredBlob,
} from "../core/ports.js";
import type {DeletedDataRepository} from "../core/deleted-data.js";

const removalWait = {attempts: 20, interval: Duration.millis(250)} as const;

/** The server removes these bytes now, so the writer must wait. */
class RemovalInProgress extends Error {
  constructor(fingerprint: string) {
    super(`The server removes the stored file ${fingerprint} now.`);
    this.name = "RemovalInProgress";
  }
}

const attempt = <A>(run: (signal: AbortSignal) => Promise<A>) =>
  Effect.tryPromise({
    try: run,
    catch: (cause) => new BlobStorageFailure({cause, operation: "put"}),
  });

/**
 * Store bytes that the server can remove at the same time. The writer waits for
 * the end of a removal, stores the bytes, and then accepts new records of them.
 * If a removal starts later, the database refuses the record.
 */
export function storeBlob(
  blobs: Pick<BlobStore, "put">,
  removals: Pick<DeletedDataRepository, "endBlobRemoval" | "findBlobRemoval">,
  write: BlobWrite,
): Effect.Effect<StoredBlob, BlobStorageFailure> {
  return Effect.gen(function*() {
    const removal = yield* attempt(async () => {
      const found = await removals.findBlobRemoval(write.sha256);
      if (found !== null && !found.finished) throw new RemovalInProgress(write.sha256);
      return found;
    }).pipe(Effect.retry({
      schedule: Schedule.spaced(removalWait.interval),
      times: removalWait.attempts,
      while: ({cause}) => cause instanceof RemovalInProgress,
    }));
    const stored = yield* attempt((fiberSignal) => blobs.put({
      ...write,
      signal: write.signal === undefined
        ? fiberSignal
        : AbortSignal.any([fiberSignal, write.signal]),
    }));
    if (removal !== null) {
      yield* attempt(() => removals.endBlobRemoval(write.sha256, removal.claimId));
    }
    return stored;
  });
}

/** Whether the database refused a record because the server removed its bytes. */
function isRemovedBlobRefusal(cause: unknown): boolean {
  return cause instanceof Error &&
    (cause.message.includes(removedBlobMessage) || isRemovedBlobRefusal(cause.cause));
}

/** Whether the publication did not find the page that it stored before. */
const isLostPage = (cause: unknown): boolean =>
  cause instanceof BlobStorageFailure && cause.operation === "open";

/** Store the bytes and the record one more time after the server removed the bytes. */
export const retryAfterBlobRemoval = <A, E, R>(
  storeAndRecord: Effect.Effect<A, E, R>,
): Effect.Effect<A, E, R> =>
  storeAndRecord.pipe(Effect.retry({
    times: 1,
    while: (failure) => isRemovedBlobRefusal(failure) || isLostPage(failure),
  }));
