import {
  type CollectionPermissions,
  type CollectionUsage,
  type DataRole,
  dataRoles,
  type DocumentLimits,
  type DocumentReach,
  type DocumentScope,
  documentScopes,
  type DocumentUsage,
  personalAreaPermissions,
  type SelectableRole,
  sharedCollectionPermissions,
} from "../core/artifact-data.js";
import {
  managesArtifactRuntime,
  type RuntimeCollectionAccess,
  type RuntimeDeclaration,
} from "../core/artifact-runtime.js";
import {
  collectionLevel,
  type DeclaredCollections,
  declaredCollections,
} from "../core/collection-path.js";
import type {Principal} from "../core/identity.js";
import type {ArtifactRecord} from "../core/model.js";

/** The caller of one operation, with the role that the caller selected. */
export interface DataCaller {
  /** Null keeps the caller's own role. A selection can only give less access. */
  readonly asRole: SelectableRole | null;
  /**
   * A manager reads the stored data outside the page. No page acts for the
   * person then, so the answer of the person to the page has no effect.
   */
  readonly outsidePage?: true;
  readonly principal: Principal;
}

/**
 * Decide the role whose rules apply to one operation. A signed-in caller is a
 * manager or a member, and only a selection makes it `public`.
 */
export function effectiveRole(
  {asRole, principal}: DataCaller,
  artifact: Pick<ArtifactRecord, "ownerPrincipalId">,
): DataRole {
  return asRole ??
    (managesArtifactRuntime(principal, artifact)
      ? dataRoles.manager
      : dataRoles.member);
}

/** Calculate what a role can do in one collection. */
export function collectionPermissions(
  {collection, scope}: {
    readonly collection: string;
    readonly scope: DocumentScope;
  },
  role: DataRole,
  declaration: RuntimeDeclaration | null,
): CollectionPermissions {
  return scope === documentScopes.personal
    ? personalAreaPermissions(declaration?.data.personal ?? false)
    : sharedPermissions(collection, role, declaredCollections(declaration));
}

/** Calculate what a role can do in one shared collection. */
export function sharedPermissions(
  collection: string,
  role: DataRole,
  declared: DeclaredCollections,
): CollectionPermissions {
  return sharedCollectionPermissions(
    declared.get(collectionLevel(collection))?.access ?? null,
    role,
  );
}

/** What the caller can do with the documents of one area. */
export interface DocumentAccess {
  readonly delete: DocumentReach;
  readonly read: boolean;
  readonly write: DocumentReach;
}

/** The rules of one declared collection, and their effect for the caller. */
export interface CollectionRules {
  /** The declared path, with a name in braces for each document ID. */
  readonly collection: string;
  readonly levels: RuntimeCollectionAccess;
  readonly you: DocumentAccess;
}

/** The access rules of one artifact for one caller. */
export interface DataRules {
  /** Null if the artifact has no personal area, or if the role has none. */
  readonly personal: DocumentAccess | null;
  readonly role: DataRole;
  readonly shared: readonly CollectionRules[];
}

/** Describe each rule of a declaration, and its effect for one role. */
export function describeRules(
  {data}: RuntimeDeclaration,
  role: DataRole,
  hasPersonalArea: boolean,
): DataRules {
  return {
    personal: data.personal && hasPersonalArea && role !== dataRoles.public
      ? documentAccess(personalAreaPermissions(true))
      : null,
    role,
    shared: Object.entries(data.collections).map(([collection, levels]) => ({
      collection,
      levels,
      you: documentAccess(sharedCollectionPermissions(levels, role)),
    })),
  };
}

function documentAccess(
  permissions: CollectionPermissions,
): DocumentAccess {
  return {
    delete: permissions.delete,
    read: permissions.read,
    write: permissions.write,
  };
}

/** What the documents of one declared or stored collection use. */
export interface SharedCollectionUsage extends DocumentUsage {
  /** The declared path, or the path with `{}` for each document ID. */
  readonly collection: string;
  /** False for documents of a collection that the declaration no longer names. */
  readonly declared: boolean;
}

/** What the documents of one artifact use, and the limits that apply. */
export interface DataUsage {
  readonly limits: DocumentLimits;
  /** The documents in the personal areas of all people together. */
  readonly personal: DocumentUsage;
  /** The shared collections that the caller can read. */
  readonly shared: readonly SharedCollectionUsage[];
  /** All documents of the artifact, also those that the caller cannot read. */
  readonly total: DocumentUsage;
}

/** Add up the stored collections that belong to the same declared path. */
export function describeUsage(
  stored: readonly CollectionUsage[],
  declaration: RuntimeDeclaration | null,
  role: DataRole,
  limits: DocumentLimits,
): DataUsage {
  const declared = declaredCollections(declaration);
  const shared = new Map<string, SharedCollectionUsage>();
  for (const [level, {path}] of declared) {
    shared.set(level, {collection: path, declared: true, ...noDocuments});
  }
  let personal = noDocuments;
  let total = noDocuments;
  for (const usage of stored) {
    total = addUsage(total, usage);
    if (usage.scope === documentScopes.personal) {
      personal = addUsage(personal, usage);
      continue;
    }
    const level = collectionLevel(usage.collection);
    const known = shared.get(level) ??
      {collection: level, declared: false, ...noDocuments};
    shared.set(level, {...known, ...addUsage(known, usage)});
  }
  return {
    limits,
    personal,
    shared: [...shared.values()]
      .filter(({collection}) =>
        sharedPermissions(collection, role, declared).read
      )
      .toSorted((left, right) => left.collection < right.collection ? -1 : 1),
    total,
  };
}

const noDocuments: DocumentUsage = {documentBytes: 0, documentCount: 0};

function addUsage(left: DocumentUsage, right: DocumentUsage): DocumentUsage {
  return {
    documentBytes: left.documentBytes + right.documentBytes,
    documentCount: left.documentCount + right.documentCount,
  };
}
