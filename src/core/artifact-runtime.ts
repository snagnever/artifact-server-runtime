import {mayChangeRestriction} from "./artifact-visibility.js";
import {
  hasCapability,
  principalCapabilities,
  principalKinds,
  type Principal,
} from "./identity.js";
import type {ArtifactRecord} from "./model.js";

/** Who can read a shared collection. */
export const runtimeReadLevels = {
  manager: "manager",
  member: "member",
  public: "public",
} as const;

/** One read level of a shared collection. */
export type RuntimeReadLevel =
  (typeof runtimeReadLevels)[keyof typeof runtimeReadLevels];

/** Who can write to a shared collection. */
export const runtimeWriteLevels = {
  author: "author",
  manager: "manager",
  member: "member",
} as const;

/** One write level of a shared collection. */
export type RuntimeWriteLevel =
  (typeof runtimeWriteLevels)[keyof typeof runtimeWriteLevels];

/** The access levels of one shared collection. */
export interface RuntimeCollectionAccess {
  readonly read: RuntimeReadLevel;
  readonly write: RuntimeWriteLevel;
}

/** The validated declaration that enables data for one artifact. */
export interface RuntimeDeclaration {
  readonly data: {
    readonly collections: Readonly<Record<string, RuntimeCollectionAccess>>;
    readonly personal: boolean;
  };
  readonly version: 1;
}

/** One validated declaration with the hash of its canonical JSON. */
export interface HashedRuntimeDeclaration {
  readonly declaration: RuntimeDeclaration;
  /** SHA-256 of the canonical JSON, as lowercase hexadecimal. */
  readonly declarationHash: string;
}

/** The runtime state of one artifact. Both values are null without a declaration. */
export interface ArtifactRuntime {
  readonly artifactId: string;
  readonly declaration: RuntimeDeclaration | null;
  readonly declarationHash: string | null;
}

/** The result of one declaration change, or of an exact retry. */
export interface ArtifactRuntimeChange extends ArtifactRuntime {
  readonly replayed: boolean;
}

/**
 * Report whether a principal is a manager of the artifact's runtime: the
 * artifact owner, a human administrator, or a service principal that can
 * manage every artifact.
 *
 * The caller must apply the visibility gate first.
 */
export function managesArtifactRuntime(
  principal: Principal,
  artifact: Pick<ArtifactRecord, "ownerPrincipalId">,
): boolean {
  return mayChangeRestriction(principal, artifact) || (
    principal.kind === principalKinds.service &&
    hasCapability(principal, principalCapabilities.manageAnyArtifact)
  );
}
