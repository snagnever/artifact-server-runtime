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

/** The documents that one declaration enables. */
export interface RuntimeData {
  readonly collections: Readonly<Record<string, RuntimeCollectionAccess>>;
  readonly personal: boolean;
}

/** The panels of Review that a page can open. */
export const runtimePanels = {
  comments: "comments",
  people: "people",
  share: "share",
} as const;

/** One panel of Review that a page can open. */
export type RuntimePanel = (typeof runtimePanels)[keyof typeof runtimePanels];

/** The device functions that Review can use for a page. */
export const runtimeDeviceUses = {
  camera: "camera",
  microphone: "microphone",
  motion: "motion",
  speech: "speech",
} as const;

/** One device function that Review can use for a page. */
export type RuntimeDeviceUse =
  (typeof runtimeDeviceUses)[keyof typeof runtimeDeviceUses];

/** The settings of each capability that a declaration can name. */
export interface RuntimeCapabilities {
  /** Review uses these device functions for the page. */
  readonly device?: {readonly use: readonly RuntimeDeviceUse[]};
  /** The page opens the comment field of Review or proposes a comment. */
  readonly comments?: Readonly<Record<string, never>>;
  /** The page offers files, and the person saves each one after a confirmation. */
  readonly downloads?: Readonly<Record<string, never>>;
  /** The artifact keeps uploaded files under these access levels. */
  readonly files?: RuntimeCollectionAccess;
  /** The page opens the panels of Review. */
  readonly interface?: {
    /** The panels whose Review buttons are hidden until the person shows them. */
    readonly hide: readonly RuntimePanel[];
  };
  /** The open pages of the artifact show each other and exchange events. */
  readonly presence?: {
    /** Present if the page can also propose a message to an agent. */
    readonly agent?: true;
    readonly topics: readonly string[];
  };
  /** The page gets the name and the role of the person. */
  readonly profile?: {
    /** Whether Review also asks for the email address of the person. */
    readonly email: boolean;
  };
  /** The page reads the current files of these artifacts of its project. */
  readonly projectFiles?: {readonly artifacts: readonly string[]};
  /** The page publishes a version, and the person accepts each change. */
  readonly publish?: Readonly<Record<string, never>>;
  /** The page asks an agent of the person a question and gets the answer. */
  readonly questions?: Readonly<Record<string, never>>;
}

/** The name of one capability of a page. */
export type RuntimeCapabilityName = keyof RuntimeCapabilities;

/** The validated declaration that enables data for one artifact. */
export type RuntimeDeclaration =
  | {readonly data: RuntimeData; readonly version: 1}
  | {
    readonly capabilities: RuntimeCapabilities;
    readonly data: RuntimeData;
    readonly version: 2;
  };

/** The capabilities that a declaration names. Version 1 names none. */
export function declaredCapabilities(
  declaration: RuntimeDeclaration | null,
): RuntimeCapabilities {
  return declaration?.version === 2 ? declaration.capabilities : {};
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
