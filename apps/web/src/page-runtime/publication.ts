import type {ConfirmationAnswer} from "./confirmations.ts";

/** One file that a page wants to add, change, or remove. */
export interface FileChange {
  /** The text of the version that the page shows. Null if it is not a text. */
  readonly before: string | null;
  readonly kind: "added" | "changed" | "removed";
  /** The media type that the page sent, or null. */
  readonly mediaType: string | null;
  readonly path: string;
  /** The text that the new version gets. Null for a removed file. */
  readonly text: string | null;
}

/** A new version that a page made and the person can accept. */
export interface ProposedPublication {
  readonly changes: readonly FileChange[];
  /** Publish the version. Null means that the person can try again. */
  readonly publish: (idempotencyKey: string) => Promise<ConfirmationAnswer | null>;
  /** The number of the version that the page shows. */
  readonly versionNumber: number;
}
