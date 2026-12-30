/** The text of the database error that refuses a record of a removed file. */
export const removedBlobMessage = "the server removed the stored file";

/** The time that deleted data stays before the server removes it. */
export const defaultDeletedDataRetentionDays = 30;

/** The longest time that an operator can choose. */
export const maximumDeletedDataRetentionDays = 3_650;

const dayMilliseconds = 24 * 60 * 60 * 1_000;

/**
 * Get the last time of deletion of the data to remove now. The answer is null
 * for an operator who keeps all deleted data.
 */
export function deletedBefore(now: Date, retentionDays: number | null): string | null {
  return retentionDays === null
    ? null
    : new Date(now.getTime() - retentionDays * dayMilliseconds).toISOString();
}

/** A stored file that the server removes now or removed a short time ago. */
export interface BlobRemoval {
  readonly claimId: string;
  readonly finished: boolean;
}

/** The stored files that one pass can remove. */
export interface BlobRemovalClaim {
  readonly claimId: string;
  readonly fingerprints: readonly string[];
}

/**
 * The permanent removal of deleted artifacts and of the stored files that no
 * record names. A removal has three steps: a claim in the database, the removal
 * in the blob store, and the confirmation in the database. While a claim
 * exists, the database refuses a new record of the same file.
 */
export interface DeletedDataRepository {
  /**
   * Claim files that no record names, and the files of a claim that a stopped
   * process left before `staleBefore`.
   */
  readonly claimBlobs: (command: {
    readonly claimedAt: string;
    readonly limit: number;
    readonly staleBefore: string;
  }) => Promise<BlobRemovalClaim>;
  /** Accept the bytes of a file again, after its writer stored them. */
  readonly endBlobRemoval: (fingerprint: string, claimId: string) => Promise<void>;
  readonly findBlobRemoval: (fingerprint: string) => Promise<BlobRemoval | null>;
  /** Record that the blob store does not have the file. */
  readonly finishBlobRemoval: (
    fingerprint: string,
    claimId: string,
    finishedAt: string,
  ) => Promise<void>;
  /** Forget the fingerprints of the files that the server removed before a time. */
  readonly forgetRemovedBlobs: (before: string) => Promise<void>;
  /** List artifacts that a person deleted at this time or before it. */
  readonly listDeletedArtifacts: (
    deletedBefore: string,
    limit: number,
  ) => Promise<readonly string[]>;
  /** Remove each record of one deleted artifact. */
  readonly removeArtifact: (artifactId: string) => Promise<void>;
}
