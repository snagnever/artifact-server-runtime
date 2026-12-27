import type {Schema} from "effect";

import {
  type RuntimeCollectionAccess,
  runtimeReadLevels,
  runtimeWriteLevels,
} from "./artifact-runtime.js";

/** The two separate areas that hold the documents of an artifact. */
export const documentScopes = {
  personal: "personal",
  shared: "shared",
} as const;

/** One area that holds documents. */
export type DocumentScope = (typeof documentScopes)[keyof typeof documentScopes];

/** The value of one document. */
export type DocumentValue = typeof Schema.JsonObject.Type;

/**
 * Selects documents of one artifact in one area. A personal area always names
 * the person who owns it, so no selection can reach every personal area.
 */
export type DocumentArea =
  | {
    readonly artifactId: string;
    readonly ownerPrincipalId: null;
    readonly scope: typeof documentScopes.shared;
  }
  | {
    readonly artifactId: string;
    readonly ownerPrincipalId: string;
    readonly scope: typeof documentScopes.personal;
  };

/** Names one collection in the shared area or in a personal area. */
export interface CollectionReference {
  readonly collection: string;
  readonly scope: DocumentScope;
}

/**
 * For how many later revisions the server keeps the last revision of a
 * collection without documents. This limits the storage for names of
 * collections that no longer exist.
 */
export const keptEmptyCollectionRevisions = 1_000;

/** Selects one document. */
export interface DocumentAddress {
  readonly area: DocumentArea;
  readonly collection: string;
  readonly documentId: string;
}

/** One stored document as a reader receives it. */
export interface ArtifactDocument {
  /** The visitor ID of the principal that created the document. */
  readonly author: string;
  readonly collection: string;
  readonly createdAt: string;
  readonly id: string;
  readonly revision: number;
  readonly updatedAt: string;
  readonly value: DocumentValue;
}

/** The idempotency key of one write and a digest of its input. */
export interface DocumentWriteKey {
  readonly idempotencyKey: string;
  readonly inputDigest: string;
}

/** One stored document with the accounts that wrote it. Never leaves the server. */
export interface StoredDocument {
  readonly authorPrincipalId: string;
  readonly document: ArtifactDocument;
  /** The key of the last write, or null if that write had no key. */
  readonly lastWriteKey: DocumentWriteKey | null;
  readonly lastWriterPrincipalId: string;
}

/** The last answer of one person to a declaration of one artifact. */
export interface DocumentConsent {
  /** The declaration that the person answered. */
  readonly declarationHash: string;
  /** Whether the page can also get the person's email address. */
  readonly emailGranted: boolean;
  readonly granted: boolean;
}

/** The stored answer of one person, with that person's ID for the artifact. */
export interface VisitorConsent extends DocumentConsent {
  readonly visitorId: string;
}

/** What a page can learn about the person who uses it. */
export interface RuntimeViewer {
  readonly manager: boolean;
  /** Null until the person answers a declaration in a browser session. */
  readonly visitorId: string | null;
}

/** Whether a page can use the documents of an artifact for one caller. */
export const consentStates = {
  granted: "granted",
  /** The caller is not a browser session, or the artifact declares nothing. */
  notRequired: "not_required",
  refused: "refused",
  /** The person has not answered the current declaration. */
  required: "required",
} as const;

/** One state of the consent of one caller. */
export type ConsentState = (typeof consentStates)[keyof typeof consentStates];

/** The limits that the operator sets for documents and uploaded files. */
export interface DocumentLimits {
  /** The largest total size of all documents of one artifact, in bytes. */
  readonly artifactBytes: number;
  /** The largest number of documents of one artifact. */
  readonly artifactDocuments: number;
  /** The largest size of one document, in bytes. */
  readonly documentBytes: number;
  /** The largest total size of all documents of the installation, in bytes. */
  readonly installationBytes: number;
  /** The writes of one principal in one artifact in each minute. */
  readonly writesPerMinute: number;
  /** The largest size of one uploaded file, in bytes. */
  readonly fileBytes: number;
  /** The largest number of uploaded files of one artifact. */
  readonly files: number;
  /** The largest total size of all uploaded files of one artifact, in bytes. */
  readonly filesBytes: number;
}

/** The limits of an installation that sets no other values. */
export const defaultDocumentLimits: DocumentLimits = {
  artifactBytes: 100 * 1024 * 1024,
  artifactDocuments: 25_000,
  documentBytes: 256 * 1024,
  installationBytes: 10 * 1024 ** 3,
  writesPerMinute: 300,
  fileBytes: 32 * 1024 * 1024,
  files: 5_000,
  filesBytes: 1024 ** 3,
};

/**
 * The default limits on Cloudflare. One D1 database holds at most 10 GB, and a
 * Worker has 128 MB of memory for all of its requests.
 */
export const cloudflareDocumentLimits: DocumentLimits = {
  ...defaultDocumentLimits,
  artifactBytes: 10 * 1024 * 1024,
  installationBytes: 250 * 1024 * 1024,
  fileBytes: 20 * 1024 * 1024,
  filesBytes: 100 * 1024 * 1024,
};

/** What the documents of one artifact use of its quota. */
export interface DocumentUsage {
  readonly documentBytes: number;
  readonly documentCount: number;
}

/** What the documents of one artifact use, and what they can use. */
export interface DocumentQuotaUsage extends DocumentUsage {
  readonly maximumDocumentBytes: number;
  readonly maximumDocumentCount: number;
}

/** What the documents of one collection use. */
export interface CollectionUsage extends DocumentUsage {
  readonly collection: string;
  readonly scope: DocumentScope;
}

/** The roles that the access rules of an artifact know. */
export const dataRoles = {
  manager: "manager",
  member: "member",
  /** A person without an account who has the public link. */
  public: "public",
} as const;

/** One role that the access rules of an artifact know. */
export type DataRole = (typeof dataRoles)[keyof typeof dataRoles];

/** The roles that a caller can select. No selection can give more access. */
export const selectableRoles = {
  member: dataRoles.member,
  public: dataRoles.public,
} as const;

/** One role that a caller can select to use the rules of that role. */
export type SelectableRole =
  (typeof selectableRoles)[keyof typeof selectableRoles];

/** Which documents of a collection a principal can change. */
export const documentReach = {
  any: "any",
  none: "none",
  own: "own",
} as const;

/** One set of documents that a principal can change. */
export type DocumentReach = (typeof documentReach)[keyof typeof documentReach];

/** What one principal can do with the documents of one collection. */
export interface CollectionPermissions {
  /** False if the declaration does not name the collection or the area. */
  readonly declared: boolean;
  readonly delete: DocumentReach;
  readonly read: boolean;
  /** Covers replacement and merge. A principal that reaches `own` can create. */
  readonly write: DocumentReach;
}

/**
 * Apply the declared access levels of one shared collection.
 *
 * Documents of a collection that the declaration no longer names stay
 * reachable for a manager, who can read and delete them.
 */
export function sharedCollectionPermissions(
  access: RuntimeCollectionAccess | null,
  role: DataRole,
): CollectionPermissions {
  const isManager = role === dataRoles.manager;
  if (access === null) {
    return {
      declared: false,
      delete: isManager ? documentReach.any : documentReach.none,
      read: isManager,
      write: documentReach.none,
    };
  }
  const write = sharedWriteReach(access, role);
  return {
    declared: true,
    delete: isManager ? documentReach.any : write,
    read: isManager || access.read === runtimeReadLevels.public ||
      (role === dataRoles.member && access.read === runtimeReadLevels.member),
    write,
  };
}

/** Apply the declaration to the caller's own personal area. */
export function personalAreaPermissions(declared: boolean): CollectionPermissions {
  return {
    declared,
    delete: documentReach.any,
    read: true,
    write: declared ? documentReach.any : documentReach.none,
  };
}

function sharedWriteReach(
  access: RuntimeCollectionAccess,
  role: DataRole,
): DocumentReach {
  if (role === dataRoles.public) return documentReach.none;
  if (access.write === runtimeWriteLevels.member) return documentReach.any;
  if (access.write === runtimeWriteLevels.author) return documentReach.own;
  return role === dataRoles.manager ? documentReach.any : documentReach.none;
}
