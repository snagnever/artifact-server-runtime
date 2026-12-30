import {Effect} from "effect";

import {
  type ArtifactRepositoryFailure,
  DataQuotaExceeded,
} from "../core/errors.js";
import type {StorageQuota, StorageUsage} from "../core/service-limits.js";

/** Refuses new files that the installation has no space for. */
export interface StorageSpace {
  /**
   * Check files that no record names yet. Files without new bytes pass, also
   * when the storage is full.
   */
  readonly requireSpace: (added: {
    readonly bytes: number;
    /** The files that a new version names. */
    readonly files: number;
  }) => Effect.Effect<void, ArtifactRepositoryFailure | DataQuotaExceeded>;
  /**
   * Check files that a record already names. The caller saves the record first
   * and removes it after a failure. Two calls at the same time then see each
   * other, so they cannot use the same space.
   */
  readonly requireReservedSpace: () => Effect.Effect<
    void,
    ArtifactRepositoryFailure | DataQuotaExceeded
  >;
}

const units = [["GiB", 1024 ** 3], ["MiB", 1024 ** 2], ["KiB", 1024]] as const;

function sizeText(bytes: number): string {
  const [name, size] = units.find(([, unit]) => bytes >= unit) ?? ["KiB", 1024];
  return `${(bytes / size).toFixed(1)} ${name}`;
}

/** Compare the usage with the quota. Null accepts each file. */
export function makeStorageSpace(
  quota: StorageQuota | null,
  readUsage: Effect.Effect<StorageUsage, ArtifactRepositoryFailure>,
): StorageSpace {
  if (quota === null) {
    return {
      requireReservedSpace: () => Effect.void,
      requireSpace: () => Effect.void,
    };
  }
  const full = (used: number) =>
    Effect.fail(new DataQuotaExceeded({
      message:
        `The stored files can use ${sizeText(quota.bytes)}, and this change needs ${sizeText(used)}. The space of a deleted artifact becomes free when the server removes its data.`,
    }));
  return {
    requireReservedSpace: Effect.fn("StorageSpace.requireReservedSpace")(function*() {
      const usage = yield* readUsage;
      if (usage.bytes > quota.bytes) yield* full(usage.bytes);
      if (usage.stagedBytes > quota.bytes) {
        yield* new DataQuotaExceeded({
          message:
            `The uploads of one hour can have ${sizeText(quota.bytes)} together, and this upload needs ${sizeText(usage.stagedBytes)}. Try again later.`,
        });
      }
    }),
    requireSpace: Effect.fn("StorageSpace.requireSpace")(function*({bytes, files}) {
      if (bytes === 0 && files === 0) return;
      const usage = yield* readUsage;
      if (bytes > 0 && usage.bytes + bytes > quota.bytes) {
        yield* full(usage.bytes + bytes);
      }
      if (files > 0 && usage.files + files > quota.files) {
        yield* new DataQuotaExceeded({
          message:
            `All versions together can have ${quota.files} files, and this change needs ${usage.files + files}. The space of a deleted artifact becomes free when the server removes its data.`,
        });
      }
    }),
  };
}
