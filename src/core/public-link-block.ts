import type {PageCursor} from "./model.js";

/** Who blocked a public link. Only the same source can end the block. */
export const publicLinkBlockSources = {
  /** An admin or an owner of the installation. */
  administrator: "administrator",
  /** The operator of the workspace service. */
  service: "service",
} as const;

export type PublicLinkBlockSource =
  typeof publicLinkBlockSources[keyof typeof publicLinkBlockSources];

/** One artifact that cannot have a public link. */
export interface PublicLinkBlock {
  readonly artifactId: string;
  readonly artifactName: string;
  readonly blockedAt: string;
  readonly projectId: string;
  readonly projectName: string;
  readonly source: PublicLinkBlockSource;
}

/** One bounded page of blocks, the newest one first. */
export interface PublicLinkBlockPage {
  readonly items: readonly PublicLinkBlock[];
  readonly nextCursor: PageCursor | null;
}

/** The artifact and the author of one change of a block. */
export interface ChangePublicLinkBlock {
  readonly artifactId: string;
  readonly changedAt: string;
  /** Null for the operator, who is not a member. */
  readonly principalId: string | null;
  readonly projectId: string;
  readonly source: PublicLinkBlockSource;
}

/** What the end of a block found. */
export type PublicLinkUnblock = "not_blocked" | "other_source" | "unblocked";

/** The stored blocks. A block that ended stays as a record. */
export interface PublicLinkBlockRepository {
  /**
   * Close the public link and block it, in one transaction. The answer is
   * false when the artifact does not exist.
   */
  readonly block: (command: ChangePublicLinkBlock) => Promise<boolean>;
  readonly list: (query: {
    readonly cursor: PageCursor | null;
    readonly limit: number;
  }) => Promise<PublicLinkBlockPage>;
  /** End the block. The public link stays closed. */
  readonly unblock: (command: ChangePublicLinkBlock) => Promise<PublicLinkUnblock>;
}
