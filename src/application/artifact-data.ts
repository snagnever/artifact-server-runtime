import {createHash} from "node:crypto";

import {Context, DateTime, Effect, Layer, Random, type Schema} from "effect";

import type {ApplicationClock} from "./application-clock.js";
import {type FindDocumentConsent, readCallerConsent} from "./artifact-consent.js";
import {
  ArtifactVisibilityService,
  type VisibleArtifact,
} from "./artifact-visibility.js";
import {
  type AuthorizationOperations,
  AuthorizationService,
} from "./authorization.js";
import {
  collectionPermissions,
  type DataCaller,
  type DataRules,
  type DataUsage,
  describeRules,
  describeUsage,
  effectiveRole,
  sharedPermissions,
} from "./data-access.js";
import {
  addedBytes,
  batchDigest,
  batchOperations,
  batchReceiptHours,
  type BatchWrite,
  type BatchWriteUsage,
  batchWriteValue,
  type DocumentBatchResult,
  type DocumentSpace,
  documentValueBytes,
  findQuotaExcess,
  parseBatch,
  rejectWrite,
} from "./document-batch.js";
import {
  mergeDocumentValue,
  parseCollectionPath,
  parseDocumentId,
  parseDocumentValue,
} from "./document-input.js";
import {
  type DocumentQuery,
  type DocumentSelectionPage,
  selectDocuments,
} from "./document-query.js";
import {parseIdempotencyKey} from "./idempotency-key.js";
import {
  type ProjectManagementFailure,
  ProjectManagementService,
} from "./project-management.js";
import {
  type ArtifactDocument,
  type CollectionPermissions,
  type CollectionReference,
  type CollectionUsage,
  consentStates,
  type DataRole,
  dataRoles,
  type DocumentAddress,
  type DocumentArea,
  type DocumentLimits,
  documentReach,
  type DocumentReach,
  type DocumentScope,
  documentScopes,
  type DocumentUsage,
  type DocumentValue,
  type DocumentWriteKey,
  keptEmptyCollectionRevisions,
  type StoredDocument,
} from "../core/artifact-data.js";
import {
  type ArtifactRuntime,
  managesArtifactRuntime,
  type RuntimeDeclaration,
} from "../core/artifact-runtime.js";
import {declaredCollections} from "../core/collection-path.js";
import {
  ArtifactNotFound,
  type ArtifactRepositoryFailure,
  type AuthorizationDenied,
  ConsentRequired,
  DataAccessDenied,
  type DataQuotaExceeded,
  DataRateLimited,
  DocumentConflict,
  DocumentNotFound,
  DocumentTooLarge,
  type DocumentWriteRejected,
  IdempotencyConflict,
  InvalidDocument,
  type InvalidIdempotencyKey,
  InvalidPagination,
  ProjectArchived,
  RuntimeNotDeclared,
} from "../core/errors.js";
import {
  isInteractiveSessionPrincipal,
  type Principal,
  principalKinds,
} from "../core/identity.js";
import type {
  AppliedDocumentBatch,
  ApplyDocumentBatch,
  ArtifactDocumentCount,
  ArtifactDocumentPage,
  CountDocumentWrites,
  DeleteArtifactDocument,
  DocumentWriteCount,
  IdGenerator,
  ListArtifactDocuments,
  ListChangedCollections,
  PutArtifactDocument,
} from "../core/ports.js";

/** The page size of a list without a limit. */
export const defaultDocumentPageSize = 100;

/** The largest page size that a list accepts. */
export const maximumDocumentPageSize = 200;

/** A page ends before its documents exceed this size, except the first one. */
export const maximumDocumentPageBytes = 1024 * 1024;

/** The documents that a query reads from the database at a time. */
const queryReadSize = 1_000;

/** The reads of a query without an account. Each one has at most 1 MiB. */
const maximumPublicQueryReads = 4;

/**
 * How often one change starts again after another write to the same document.
 * The random pause before each new attempt has a limit that doubles.
 */
const maximumAttempts = 8;
const firstPauseMilliseconds = 5;

const millisecondsPerMinute = 60_000;

interface ArtifactSelection extends DataCaller {
  readonly artifactId: string;
  readonly projectId: string | null;
}

/** Selects the documents of one artifact in one area for one principal. */
export interface ReadArtifactDataCommand extends ArtifactSelection {
  readonly scope: DocumentScope;
}

interface DocumentPageRequest {
  /** Return only documents after this ID, or start at the first one. */
  readonly after: string | null;
  readonly limit: number;
}

/** Selects one page of the documents in one collection. */
export interface ListDocumentsCommand
  extends ReadArtifactDataCommand, DocumentPageRequest {
  readonly collection: string;
}

interface DocumentQueryRequest extends DocumentQuery {
  /** Continue after the page that returned this cursor. */
  readonly cursor: string | null;
  readonly limit: number;
}

/** Selects one page of the documents in one collection that match a query. */
export interface QueryDocumentsCommand
  extends ReadArtifactDataCommand, DocumentQueryRequest {
  readonly collection: string;
}

/** Selects one document. */
export interface ReadDocumentCommand extends ReadArtifactDataCommand {
  readonly collection: string;
  readonly documentId: string;
}

/** Selects one public collection for a person without an account. */
export interface ReadPublicCollectionCommand {
  readonly artifactId: string;
  readonly collection: string;
}

/** Selects one page of the documents in one public collection. */
export interface ListPublicDocumentsCommand
  extends ReadPublicCollectionCommand, DocumentPageRequest {}

/** Selects the documents in one public collection that match a query. */
export interface QueryPublicDocumentsCommand
  extends ReadPublicCollectionCommand, DocumentQueryRequest {}

/** Selects one document in one public collection. */
export interface ReadPublicDocumentCommand extends ReadPublicCollectionCommand {
  readonly documentId: string;
}

/** Input for a change that depends on the stored revision of a document. */
export interface ChangeDocumentCommand extends ReadDocumentCommand {
  /**
   * The revision that the caller read, or 0 if the document must not exist.
   * Null applies the change to the stored state. Only a browser session can
   * send null.
   */
  readonly expectedRevision: number | null;
}

/** Input for changing several documents of one artifact completely or not at all. */
export interface ApplyBatchCommand extends ArtifactSelection {
  /** Makes a retry safe. The server recognizes it for `batchReceiptHours`. */
  readonly idempotencyKey: string;
  readonly writes: readonly BatchWrite[];
}

/** How a write treats the stored value. */
export const documentWriteModes = {
  merge: "merge",
  replace: "replace",
} as const;

/** Input for creating, replacing, or merging one document. */
export interface WriteDocumentCommand extends ChangeDocumentCommand {
  /**
   * Makes a retry safe. The document stores the key of its last write, so an
   * exact retry returns the result of that write. Null stores no key.
   */
  readonly idempotencyKey: string | null;
  readonly mode: (typeof documentWriteModes)[keyof typeof documentWriteModes];
  readonly value: Schema.Json;
}

/** Selects one artifact for a question about the caller's own access. */
export type DescribeDataCommand = ArtifactSelection;

/** Who the caller is for one artifact. */
export interface DataIdentity {
  readonly role: DataRole;
  /**
   * The author of the documents that the caller creates. Null until the caller
   * writes a document or answers a declaration.
   */
  readonly visitorId: string | null;
}

/** One shared collection that has documents, for a manager. */
export interface StoredCollection extends ArtifactDocumentCount {
  /** False if the declaration no longer names the collection. */
  readonly declared: boolean;
  readonly delete: DocumentReach;
  readonly write: DocumentReach;
}

/** The shared data that an artifact keeps, for a manager. */
export interface StoredData {
  readonly collections: readonly StoredCollection[];
  /** The author of the documents that the caller creates, or null. */
  readonly visitorId: string | null;
}

/** One page of documents. */
export interface DocumentPage {
  readonly documents: readonly ArtifactDocument[];
  /** The ID to continue after, or null at the end of the collection. */
  readonly nextAfter: string | null;
}

/**
 * The result of a write. It leaves out the stored value and its author,
 * because an access level can allow a write without a read.
 */
export interface DocumentWriteResult {
  readonly collection: string;
  readonly id: string;
  /** True if the document already had the result of this idempotency key. */
  readonly replayed: boolean;
  readonly revision: number;
  readonly updatedAt: string;
}

/** The result of a deletion. */
export interface DocumentDeletionResult {
  readonly existed: boolean;
}

/** Selects the changes of one artifact that the caller can read. */
export interface ListChangesCommand extends ArtifactSelection {
  /** The revision of the last answer. Null reads only the current revision. */
  readonly after: number | null;
}

/** Selects the changes of public collections for a person without an account. */
export type ListPublicChangesCommand = Pick<
  ListChangesCommand,
  "after" | "artifactId"
>;

/** The collections that changed after a revision, without their documents. */
export interface DocumentChanges {
  /**
   * The changed collections that the caller can read. Null means that each
   * collection can have a change, because the known revision is too old.
   */
  readonly collections: readonly CollectionReference[] | null;
  /** The revision to send as `after` in the next request. */
  readonly revision: number;
}

/** Persistence and configuration required by the documents of artifacts. */
export interface ArtifactDataDependencies {
  readonly clock: ApplicationClock;
  readonly ids: Pick<IdGenerator, "visitorId">;
  readonly limits: DocumentLimits;
  readonly repository: {
    readonly applyDocumentBatch: (
      command: ApplyDocumentBatch,
    ) => Effect.Effect<number | null, ArtifactRepositoryFailure | DataQuotaExceeded>;
    readonly countDocuments: (
      area: DocumentArea,
    ) => Effect.Effect<readonly ArtifactDocumentCount[], ArtifactRepositoryFailure>;
    readonly countDocumentWrites: (
      command: CountDocumentWrites,
    ) => Effect.Effect<DocumentWriteCount | null, ArtifactRepositoryFailure>;
    readonly deleteDocument: (
      command: DeleteArtifactDocument,
    ) => Effect.Effect<boolean, ArtifactRepositoryFailure>;
    readonly findConsent: FindDocumentConsent;
    readonly findDocument: (
      address: DocumentAddress,
    ) => Effect.Effect<StoredDocument | null, ArtifactRepositoryFailure>;
    readonly findDocumentBatch: (
      artifactId: string,
      principalId: string,
      idempotencyKey: string,
    ) => Effect.Effect<AppliedDocumentBatch | null, ArtifactRepositoryFailure>;
    readonly findDocuments: (
      addresses: readonly DocumentAddress[],
    ) => Effect.Effect<readonly (StoredDocument | null)[], ArtifactRepositoryFailure>;
    readonly findDocumentUsage: (
      artifactId: string,
    ) => Effect.Effect<DocumentUsage, ArtifactRepositoryFailure>;
    readonly findInstallationBytes: () => Effect.Effect<
      number,
      ArtifactRepositoryFailure
    >;
    readonly findLastRevision: (
      artifactId: string,
    ) => Effect.Effect<number | null, ArtifactRepositoryFailure>;
    readonly findRuntime: (
      projectId: string,
      artifactId: string,
    ) => Effect.Effect<ArtifactRuntime, ArtifactRepositoryFailure>;
    readonly findVisitorId: (
      artifactId: string,
      principalId: string,
    ) => Effect.Effect<string | null, ArtifactRepositoryFailure>;
    readonly listChangedCollections: (
      query: ListChangedCollections,
    ) => Effect.Effect<readonly CollectionReference[], ArtifactRepositoryFailure>;
    readonly listDocuments: (
      query: ListArtifactDocuments,
    ) => Effect.Effect<ArtifactDocumentPage, ArtifactRepositoryFailure>;
    readonly measureCollections: (
      artifactId: string,
    ) => Effect.Effect<readonly CollectionUsage[], ArtifactRepositoryFailure>;
    readonly putDocument: (
      command: PutArtifactDocument,
    ) => Effect.Effect<number | null, ArtifactRepositoryFailure | DataQuotaExceeded>;
  };
}

/** Expected failures of every operation on documents. */
export type ArtifactDataFailure =
  | ArtifactNotFound
  | ArtifactRepositoryFailure
  | AuthorizationDenied
  | ConsentRequired
  | DataAccessDenied
  | InvalidDocument
  | ProjectManagementFailure
  | RuntimeNotDeclared;

/** Expected failures of a read without an account. */
export type PublicDataFailure =
  | ArtifactNotFound
  | ArtifactRepositoryFailure
  | DataAccessDenied
  | InvalidDocument
  | RuntimeNotDeclared;

/** Expected failures of a change to one document. */
export type DocumentChangeFailure =
  | ArtifactDataFailure
  | DataRateLimited
  | DocumentConflict;

interface ArtifactDataOperations {
  /**
   * Apply several writes in one transaction. The access rules of a single write
   * apply to each one. If one fails, the batch changes nothing.
   */
  readonly applyBatch: (command: ApplyBatchCommand) => Effect.Effect<
    DocumentBatchResult,
    | DocumentChangeFailure
    | DocumentTooLarge
    | DocumentWriteRejected
    | IdempotencyConflict
    | InvalidIdempotencyKey
  >;
  /** Delete one document. The deletion of an absent document succeeds. */
  readonly deleteDocument: (
    command: ChangeDocumentCommand,
  ) => Effect.Effect<DocumentDeletionResult, DocumentChangeFailure>;
  /** Describe the rules of the declaration, and what the caller can do. */
  readonly describeRules: (
    command: DescribeDataCommand,
  ) => Effect.Effect<DataRules, ArtifactDataFailure>;
  /** Measure the collections that the caller can read, and name the limits. */
  readonly describeUsage: (
    command: DescribeDataCommand,
  ) => Effect.Effect<DataUsage, ArtifactDataFailure>;
  /**
   * Read the revision of the last change without an access check. Give it only to
   * the server itself, and call `listChanges` before an answer to a caller.
   */
  readonly findLastRevision: (
    artifactId: string,
  ) => Effect.Effect<number | null, ArtifactRepositoryFailure>;
  readonly getDocument: (
    command: ReadDocumentCommand,
  ) => Effect.Effect<ArtifactDocument, ArtifactDataFailure | DocumentNotFound>;
  /** Read one document of a public collection without an account. */
  readonly getPublicDocument: (
    command: ReadPublicDocumentCommand,
  ) => Effect.Effect<ArtifactDocument, DocumentNotFound | PublicDataFailure>;
  /** Tell the caller's role, and the ID that the caller has as an author. */
  readonly identifyCaller: (
    command: DescribeDataCommand,
  ) => Effect.Effect<DataIdentity, ArtifactDataFailure>;
  /**
   * List the collections that changed after a revision and that the caller can
   * read. The personal area of another person never has an effect on the list.
   */
  readonly listChanges: (
    command: ListChangesCommand,
  ) => Effect.Effect<DocumentChanges, ArtifactDataFailure>;
  /** List the collections that the principal can read, with their counts. */
  readonly listCollections: (
    command: ReadArtifactDataCommand,
  ) => Effect.Effect<readonly ArtifactDocumentCount[], ArtifactDataFailure>;
  /**
   * List the shared collections that have documents, and what the manager can
   * do in each one. It never includes the personal area of a person.
   */
  readonly listStoredData: (
    command: DescribeDataCommand,
  ) => Effect.Effect<StoredData, ArtifactDataFailure>;
  readonly listDocuments: (
    command: ListDocumentsCommand,
  ) => Effect.Effect<DocumentPage, ArtifactDataFailure | InvalidPagination>;
  /** List the public collections that changed, without an account. */
  readonly listPublicChanges: (
    command: ListPublicChangesCommand,
  ) => Effect.Effect<
    DocumentChanges,
    ArtifactNotFound | ArtifactRepositoryFailure | RuntimeNotDeclared
  >;
  /** List the documents of a public collection without an account. */
  readonly listPublicDocuments: (
    command: ListPublicDocumentsCommand,
  ) => Effect.Effect<DocumentPage, InvalidPagination | PublicDataFailure>;
  /**
   * Filter and sort the documents of one collection. It fails with
   * `DocumentTooLarge` only for the role `public`.
   */
  readonly queryDocuments: (
    command: QueryDocumentsCommand,
  ) => Effect.Effect<
    DocumentSelectionPage,
    ArtifactDataFailure | DocumentTooLarge | InvalidPagination
  >;
  /**
   * Query a public collection without an account. It fails with
   * `DocumentTooLarge` if the server must read too many documents.
   */
  readonly queryPublicDocuments: (
    command: QueryPublicDocumentsCommand,
  ) => Effect.Effect<
    DocumentSelectionPage,
    DocumentTooLarge | InvalidPagination | PublicDataFailure
  >;
  readonly writeDocument: (
    command: WriteDocumentCommand,
  ) => Effect.Effect<
    DocumentWriteResult,
    | DataQuotaExceeded
    | DocumentChangeFailure
    | DocumentTooLarge
    | IdempotencyConflict
    | InvalidIdempotencyKey
  >;
}

/** Reads and changes the documents that an artifact's declaration enables. */
export class ArtifactDataService extends Context.Service<
  ArtifactDataService,
  ArtifactDataOperations
>()("artifact-server/application/ArtifactDataService") {
  /** Construct the document store from deployment-neutral persistence. */
  static readonly layer = (
    dependencies: ArtifactDataDependencies,
  ): Layer.Layer<
    ArtifactDataService,
    never,
    ArtifactVisibilityService | AuthorizationService | ProjectManagementService
  > =>
    Layer.effect(
      ArtifactDataService,
      Effect.gen(function*() {
        const authorization = yield* AuthorizationService;
        const projects = yield* ProjectManagementService;
        const visibility = yield* ArtifactVisibilityService;
        return makeArtifactDataService(
          dependencies,
          authorization,
          projects,
          visibility,
        );
      }),
    );
}

function makeArtifactDataService(
  dependencies: ArtifactDataDependencies,
  authorization: AuthorizationOperations,
  projects: ProjectManagementService["Service"],
  visibility: ArtifactVisibilityService["Service"],
): ArtifactDataOperations {
  const {limits, repository} = dependencies;

  const requireReadableArtifact = Effect.fn(
    "ArtifactDataService.requireReadableArtifact",
  )(function*(
    {artifactId, asRole, principal, projectId}: ArtifactSelection,
  ) {
    const project = projectId === null
      ? yield* projects.resolveActiveProject({principal, projectId})
      : yield* projects.getProject({principal, projectId});
    const artifact = yield* visibility.requireArtifact(
      principal,
      project.id,
      artifactId,
    );
    yield* authorization.requireArtifactRead(principal);
    if (asRole === dataRoles.public) yield* requirePublicLink(artifactId);
    return {artifact, project};
  });

  /** Find an artifact for a person who has no account. */
  const requirePublicLink = Effect.fnUntraced(function*(artifactId: string) {
    const {artifact} = yield* visibility.requirePublicArtifact(artifactId).pipe(
      // Without an account, an artifact that is not public does not exist.
      Effect.catchTag("ContentSessionRequired", () =>
        Effect.fail(new ArtifactNotFound({
          message: "The artifact does not exist.",
        }))),
    );
    return artifact;
  });

  const requireChangeableArtifact = Effect.fn(
    "ArtifactDataService.requireChangeableArtifact",
  )(function*(command: ArtifactSelection, writes: number) {
    const {artifact, project} = yield* requireReadableArtifact(command);
    yield* authorization.requireDocumentWrite(command.principal);
    if (project.archivedAt !== null) {
      return yield* new ProjectArchived({
        message: "The project is archived and cannot accept new work.",
      });
    }
    yield* requireWriteRate(command, writes);
    return artifact;
  });

  /**
   * Count the writes of a request, and refuse them above the limit of the
   * minute. A write that the server refuses later also counts.
   */
  const requireWriteRate = Effect.fnUntraced(function*(
    {artifactId, principal}: ArtifactSelection,
    writes: number,
  ) {
    const now = DateTime.toEpochMillis(yield* dependencies.clock.now);
    const counted = yield* repository.countDocumentWrites({
      artifactId,
      minute: Math.floor(now / millisecondsPerMinute),
      principalId: principal.id,
      writes,
    });
    if (counted === null || counted.writes <= limits.writesPerMinute) return;
    const nextMinute = (counted.minute + 1) * millisecondsPerMinute;
    const retryAfterSeconds = Math.ceil((nextMinute - now) / 1000);
    yield* new DataRateLimited({
      message:
        `One person or service key can make ${limits.writesPerMinute} writes per minute in an artifact. Try again in ${retryAfterSeconds} seconds.`,
      retryAfterSeconds,
    });
  });

  /** Read the declaration, and refuse a page that the person did not accept. */
  const requireRuntime = Effect.fn("ArtifactDataService.requireRuntime")(
    function*(
      {asRole, outsidePage, principal}: DataCaller,
      artifact: VisibleArtifact,
    ) {
      const runtime = yield* repository.findRuntime(
        artifact.projectId,
        artifact.id,
      );
      // A person without an account reads public documents without a question.
      if (asRole === dataRoles.public) return runtime;
      if (outsidePage === true) {
        if (!managesArtifactRuntime(principal, artifact)) {
          return yield* new DataAccessDenied({
            message:
              "Only the owner and the administrators can manage the stored data.",
          });
        }
        return runtime;
      }
      const {state} = yield* readCallerConsent(
        repository.findConsent,
        principal,
        runtime,
      );
      if (
        state === consentStates.refused || state === consentStates.required
      ) {
        return yield* new ConsentRequired({
          message:
            "The person has not accepted the current data declaration of the artifact.",
        });
      }
      return runtime;
    },
  );

  const selectDocument = Effect.fnUntraced(function*(command: ReadDocumentCommand) {
    const address: DocumentAddress = {
      area: yield* documentArea(command),
      collection: yield* parseCollectionPath(command.collection),
      documentId: yield* parseDocumentId(command.documentId),
    };
    return address;
  });

  const listCollections = Effect.fn("ArtifactDataService.listCollections")(
    function*(command: ReadArtifactDataCommand) {
      const {artifact} = yield* requireReadableArtifact(command);
      const area = yield* documentArea(command);
      const {declaration} = yield* requireRuntime(command, artifact);
      const counts = yield* repository.countDocuments(area);
      if (command.scope === documentScopes.personal) {
        if (counts.length === 0 && declaration?.data.personal !== true) {
          return yield* notDeclared(command.scope);
        }
        return counts;
      }
      const declared = declaredCollections(declaration);
      const role = effectiveRole(command, artifact);
      // A nested path stays out until one of its collections has a document.
      const collections = new Map(
        [...declared.values()]
          .filter(({path}) => !path.includes("/"))
          .map(({path}) => [path, 0]),
      );
      for (const {collection, documentCount} of counts) {
        collections.set(collection, documentCount);
      }
      const readable = [...collections]
        .filter(([collection]) =>
          sharedPermissions(collection, role, declared).read
        )
        .toSorted(([left], [right]) => left < right ? -1 : 1);
      if (declaration === null && readable.length === 0) {
        return yield* notDeclared(command.scope);
      }
      return readable.map(([collection, documentCount]) => ({
        collection,
        documentCount,
      }));
    },
  );

  const listStoredData = Effect.fn("ArtifactDataService.listStoredData")(
    function*(command: DescribeDataCommand) {
      const {artifact} = yield* requireReadableArtifact(command);
      const {declaration} = yield* requireRuntime(
        {...command, asRole: null, outsidePage: true},
        artifact,
      );
      const counts = yield* repository.countDocuments({
        artifactId: artifact.id,
        ownerPrincipalId: null,
        scope: documentScopes.shared,
      });
      const collections = declaredCollections(declaration);
      const stored: StoredData = {
        collections: counts
          .map(({collection, documentCount}) => {
            const {declared, delete: deletes, write} = sharedPermissions(
              collection,
              dataRoles.manager,
              collections,
            );
            return {collection, declared, delete: deletes, documentCount, write};
          })
          .toSorted((left, right) => left.collection < right.collection ? -1 : 1),
        visitorId: yield* repository.findVisitorId(
          artifact.id,
          command.principal.id,
        ),
      };
      return stored;
    },
  );

  const findRules = Effect.fn("ArtifactDataService.describeRules")(
    function*(command: DescribeDataCommand) {
      const {artifact} = yield* requireReadableArtifact(command);
      const {declaration} = yield* repository.findRuntime(
        artifact.projectId,
        artifact.id,
      );
      if (declaration === null) return yield* noDeclaration();
      return describeRules(
        declaration,
        effectiveRole(command, artifact),
        command.principal.kind !== principalKinds.service,
      );
    },
  );

  const findUsage = Effect.fn("ArtifactDataService.describeUsage")(
    function*(command: DescribeDataCommand) {
      const {artifact} = yield* requireReadableArtifact(command);
      const {declaration} = yield* requireRuntime(command, artifact);
      const stored = yield* repository.measureCollections(artifact.id);
      if (declaration === null && stored.length === 0) {
        return yield* noDeclaration();
      }
      return describeUsage(
        stored,
        declaration,
        effectiveRole(command, artifact),
        limits,
      );
    },
  );

  const identifyCaller = Effect.fn("ArtifactDataService.identifyCaller")(
    function*(command: DescribeDataCommand) {
      const {artifact} = yield* requireReadableArtifact(command);
      const identity: DataIdentity = {
        role: effectiveRole(command, artifact),
        visitorId: yield* repository.findVisitorId(
          artifact.id,
          command.principal.id,
        ),
      };
      return identity;
    },
  );

  /**
   * Read the current revision before the collections. A change between the two
   * reads can then appear twice, but never be lost.
   */
  const readChanges = Effect.fnUntraced(function*(
    after: number | null,
    artifactId: string,
    role: DataRole,
    declaration: RuntimeDeclaration,
    personalOwnerId: string | null,
  ): Effect.fn.Return<DocumentChanges, ArtifactRepositoryFailure> {
    const revision = (yield* repository.findLastRevision(artifactId)) ?? 0;
    if (after === null || after === revision) return {collections: [], revision};
    // A restored database can have a lower revision than an earlier answer.
    if (after > revision || revision - after > keptEmptyCollectionRevisions) {
      return {collections: null, revision};
    }
    const changed = yield* repository.listChangedCollections({
      after,
      artifactId,
      personalOwnerId,
    });
    return {
      collections: changed.filter((collection) =>
        collectionPermissions(collection, role, declaration).read
      ),
      revision,
    };
  });

  const listChanges = Effect.fn("ArtifactDataService.listChanges")(
    function*(command: ListChangesCommand) {
      const {artifact} = yield* requireReadableArtifact(command);
      const {declaration} = yield* requireRuntime(command, artifact);
      if (declaration === null) return yield* noDeclaration();
      const {after, asRole, principal} = command;
      return yield* readChanges(
        after,
        artifact.id,
        effectiveRole(command, artifact),
        declaration,
        principal.kind === principalKinds.service || asRole === dataRoles.public
          ? null
          : principal.id,
      );
    },
  );

  const listPublicChanges = Effect.fn("ArtifactDataService.listPublicChanges")(
    function*({after, artifactId}: ListPublicChangesCommand) {
      const artifact = yield* requirePublicLink(artifactId);
      const {declaration} = yield* repository.findRuntime(
        artifact.projectId,
        artifact.id,
      );
      if (declaration === null) return yield* noDeclaration();
      return yield* readChanges(
        after,
        artifact.id,
        dataRoles.public,
        declaration,
        null,
      );
    },
  );

  const readPage = Effect.fnUntraced(function*(
    area: DocumentArea,
    collection: string,
    {after, limit}: DocumentPageRequest,
  ): Effect.fn.Return<DocumentPage, ArtifactRepositoryFailure> {
    const {documents, hasMore} = yield* repository.listDocuments({
      after,
      area,
      collection,
      limit,
      maximumBytes: maximumDocumentPageBytes,
    });
    return {
      documents: documents.map(({document}) => document),
      nextAfter: hasMore ? documents.at(-1)?.document.id ?? null : null,
    };
  });

  const listDocuments = Effect.fn("ArtifactDataService.listDocuments")(
    function*(command: ListDocumentsCommand) {
      const {artifact} = yield* requireReadableArtifact(command);
      const area = yield* documentArea(command);
      const collection = yield* parseCollectionPath(command.collection);
      const page = yield* parsePageRequest(command);
      const permissions = permissionsFor(
        command,
        artifact,
        yield* requireRuntime(command, artifact),
      );
      yield* requireRead(command.scope, permissions);
      const {documents, nextAfter} = yield* readPage(area, collection, page);
      if (!permissions.declared && page.after === null && documents.length === 0) {
        return yield* notDeclared(command.scope);
      }
      return {documents, nextAfter};
    },
  );

  /**
   * Read the collection in pages and collect the documents that match. If a
   * document changes during the query, the query sees one of its two states.
   */
  const runQuery = Effect.fnUntraced(function*(
    area: DocumentArea,
    collection: string,
    request: DocumentQueryRequest,
    maximumReads: number,
  ) {
    yield* parsePageRequest({after: null, limit: request.limit});
    const selection = yield* selectDocuments(
      {artifactId: area.artifactId, collection, scope: area.scope},
      request,
      {...request, maximumBytes: maximumDocumentPageBytes},
    );
    let after = selection.startAfter;
    let found = after !== null;
    for (let reads = 1;; reads += 1) {
      const {documents, hasMore} = yield* repository.listDocuments({
        after,
        area,
        collection,
        limit: queryReadSize,
        maximumBytes: maximumDocumentPageBytes,
      });
      for (const {document} of documents) selection.offer(document);
      found ||= documents.length > 0;
      if (!hasMore || selection.isComplete()) {
        return {found, page: selection.page()};
      }
      if (reads === maximumReads) {
        return yield* new DocumentTooLarge({
          message:
            "The collection is too large for a query without an account. Use a list.",
        });
      }
      after = documents.at(-1)?.document.id ?? null;
    }
  });

  const queryDocuments = Effect.fn("ArtifactDataService.queryDocuments")(
    function*(command: QueryDocumentsCommand) {
      const {artifact} = yield* requireReadableArtifact(command);
      const area = yield* documentArea(command);
      const collection = yield* parseCollectionPath(command.collection);
      const permissions = permissionsFor(
        command,
        artifact,
        yield* requireRuntime(command, artifact),
      );
      yield* requireRead(command.scope, permissions);
      const {found, page} = yield* runQuery(
        area,
        collection,
        command,
        command.asRole === dataRoles.public
          ? maximumPublicQueryReads
          : Number.POSITIVE_INFINITY,
      );
      if (!permissions.declared && !found) return yield* notDeclared(command.scope);
      return page;
    },
  );

  /**
   * Admit a read without an account. The public link and the declaration are
   * read again for each request, so a change of one of them applies at once.
   */
  const requirePublicArea = Effect.fn("ArtifactDataService.requirePublicArea")(
    function*({artifactId, collection}: ReadPublicCollectionCommand) {
      const artifact = yield* requirePublicLink(artifactId);
      const {declaration} = yield* repository.findRuntime(
        artifact.projectId,
        artifact.id,
      );
      yield* requireRead(
        documentScopes.shared,
        sharedPermissions(
          collection,
          dataRoles.public,
          declaredCollections(declaration),
        ),
      );
      const area: DocumentArea = {
        artifactId: artifact.id,
        ownerPrincipalId: null,
        scope: documentScopes.shared,
      };
      return area;
    },
  );

  const listPublicDocuments = Effect.fn(
    "ArtifactDataService.listPublicDocuments",
  )(function*(command: ListPublicDocumentsCommand) {
    const collection = yield* parseCollectionPath(command.collection);
    const page = yield* parsePageRequest(command);
    return yield* readPage(yield* requirePublicArea(command), collection, page);
  });

  const queryPublicDocuments = Effect.fn(
    "ArtifactDataService.queryPublicDocuments",
  )(function*(command: QueryPublicDocumentsCommand) {
    const collection = yield* parseCollectionPath(command.collection);
    const {page} = yield* runQuery(
      yield* requirePublicArea(command),
      collection,
      command,
      maximumPublicQueryReads,
    );
    return page;
  });

  const getPublicDocument = Effect.fn("ArtifactDataService.getPublicDocument")(
    function*(command: ReadPublicDocumentCommand) {
      const collection = yield* parseCollectionPath(command.collection);
      const documentId = yield* parseDocumentId(command.documentId);
      const area = yield* requirePublicArea(command);
      const stored = yield* repository.findDocument({area, collection, documentId});
      return stored === null ? yield* documentNotFound() : stored.document;
    },
  );

  const getDocument = Effect.fn("ArtifactDataService.getDocument")(
    function*(command: ReadDocumentCommand) {
      const {artifact} = yield* requireReadableArtifact(command);
      const address = yield* selectDocument(command);
      const permissions = permissionsFor(
        command,
        artifact,
        yield* requireRuntime(command, artifact),
      );
      yield* requireRead(command.scope, permissions);
      const stored = yield* repository.findDocument(address);
      if (stored !== null) return stored.document;
      if (!permissions.declared) return yield* notDeclared(command.scope);
      return yield* documentNotFound();
    },
  );

  const writeDocument = Effect.fn("ArtifactDataService.writeDocument")(
    function*(command: WriteDocumentCommand) {
      const artifact = yield* requireChangeableArtifact(command, 1);
      yield* requireExpectedRevision(command);
      const address = yield* selectDocument(command);
      const value = yield* parseDocumentValue(command.value);
      const writeKey = command.idempotencyKey === null
        ? null
        : {
          idempotencyKey: yield* parseIdempotencyKey(command.idempotencyKey),
          inputDigest: writeInputDigest(command, value),
        };
      return yield* untilApplied(Effect.gen(function*() {
        const runtime = yield* requireRuntime(command, artifact);
        const permissions = permissionsFor(command, artifact, runtime);
        if (!permissions.declared || runtime.declarationHash === null) {
          return yield* notDeclared(command.scope);
        }
        const stored = yield* repository.findDocument(address);
        yield* requireReach(permissions.write, command.principal, stored);
        if (
          stored !== null &&
          (yield* isLastWrite(writeKey, command.principal, stored))
        ) {
          return {
            collection: address.collection,
            id: address.documentId,
            replayed: true,
            revision: stored.document.revision,
            updatedAt: stored.document.updatedAt,
          };
        }
        yield* requireRevision(command.expectedRevision, stored);
        const valueJson = JSON.stringify(nextValue(command, stored, value));
        const sizeBytes = Buffer.byteLength(valueJson, "utf8");
        yield* requireDocumentSize(sizeBytes);
        const writtenAt = DateTime.formatIso(yield* dependencies.clock.now);
        const revision = yield* repository.putDocument({
          address,
          declarationHash: runtime.declarationHash,
          expectedRevision: stored?.document.revision ?? null,
          limits,
          principalId: command.principal.id,
          projectId: artifact.projectId,
          sizeBytes,
          valueJson,
          visitorId: dependencies.ids.visitorId(),
          writeKey,
          writtenAt,
        });
        return revision === null ? null : {
          collection: address.collection,
          id: address.documentId,
          replayed: false,
          revision,
          updatedAt: writtenAt,
        };
      }));
    },
  );

  /** Return the result of a batch that an earlier request applied. */
  const findAppliedBatch = Effect.fnUntraced(function*(
    {artifactId, principal, writes}: ApplyBatchCommand,
    idempotencyKey: string,
    inputDigest: string,
    receiptsStartAt: string,
  ) {
    const applied = yield* repository.findDocumentBatch(
      artifactId,
      principal.id,
      idempotencyKey,
    );
    if (applied === null || applied.appliedAt < receiptsStartAt) return null;
    if (applied.inputDigest !== inputDigest) {
      return yield* new IdempotencyConflict({
        message: "The idempotency key was already used with different input.",
      });
    }
    return batchResult(writes, applied, true);
  });

  /** Check one write against the stored document and calculate its change. */
  const prepareWrite = Effect.fnUntraced(function*(
    {address, permissions, write}: AdmittedWrite,
    principal: Principal,
    stored: StoredDocument | null,
  ) {
    const isDeletion = write.op === batchOperations.delete;
    yield* requireReach(
      isDeletion ? permissions.delete : permissions.write,
      principal,
      stored,
    );
    // The deletion of an absent document succeeds, as in a single write.
    if (!isDeletion || stored !== null) {
      yield* requireRevision(write.expectedRevision, stored);
    }
    const value = yield* batchWriteValue(write, stored);
    const valueJson = value === null ? null : JSON.stringify(value);
    const sizeBytes = valueJson === null
      ? null
      : Buffer.byteLength(valueJson, "utf8");
    if (sizeBytes !== null) yield* requireDocumentSize(sizeBytes);
    return {
      address,
      previousBytes: stored === null
        ? null
        : documentValueBytes(stored.document.value),
      sizeBytes,
      stored,
      valueJson,
    } satisfies PreparedWrite;
  });

  const requireDocumentSize = Effect.fnUntraced(function*(
    sizeBytes: number,
  ): Effect.fn.Return<void, DocumentTooLarge> {
    if (sizeBytes > limits.documentBytes) {
      yield* new DocumentTooLarge({
        message: `A document can use at most ${limits.documentBytes} bytes.`,
      });
    }
  });

  /** Check the parts of one write that do not depend on stored documents. */
  const admitWrite = Effect.fnUntraced(function*(
    command: ApplyBatchCommand,
    artifact: VisibleArtifact,
    runtime: ArtifactRuntime,
    write: BatchWrite,
  ) {
    const target = {...command, ...write};
    yield* requireExpectedRevision(target);
    const address = yield* selectDocument(target);
    const permissions = permissionsFor(target, artifact, runtime);
    const reach = write.op === batchOperations.delete
      ? permissions.delete
      : permissions.write;
    if (!permissions.declared && reach === documentReach.none) {
      return yield* notDeclared(write.scope);
    }
    if (reach === documentReach.none) return yield* accessDenied();
    // The failure of a text replacement tells whether the text occurs.
    if (write.op === batchOperations.replaceText) {
      yield* requireRead(write.scope, permissions);
    }
    return {address, permissions, write} satisfies AdmittedWrite;
  });

  /** Calculate the space that the two quotas leave for one artifact. */
  const findSpace = Effect.fnUntraced(function*(artifactId: string) {
    const usage = yield* repository.findDocumentUsage(artifactId);
    const installationBytes = yield* repository.findInstallationBytes();
    return {
      bytes: Math.min(
        limits.artifactBytes - usage.documentBytes,
        limits.installationBytes - installationBytes,
      ),
      documents: limits.artifactDocuments - usage.documentCount,
    } satisfies DocumentSpace;
  });

  const applyBatch = Effect.fn("ArtifactDataService.applyBatch")(
    function*(command: ApplyBatchCommand) {
      const {artifactId, principal, writes} = command;
      const artifact = yield* requireChangeableArtifact(command, writes.length);
      const idempotencyKey = yield* parseIdempotencyKey(command.idempotencyKey);
      yield* parseBatch(writes);
      const inputDigest = batchDigest(writes);
      return yield* untilApplied(Effect.gen(function*() {
        const runtime = yield* requireRuntime(command, artifact);
        const admitted = yield* Effect.forEach(writes, (write, index) =>
          admitWrite(command, artifact, runtime, write).pipe(
            Effect.mapError(rejectWrite(index)),
          ));
        const now = yield* dependencies.clock.now;
        const receiptsStartAt = DateTime.formatIso(
          DateTime.subtract(now, {hours: batchReceiptHours}),
        );
        const applied = yield* findAppliedBatch(
          command,
          idempotencyKey,
          inputDigest,
          receiptsStartAt,
        );
        if (applied !== null) return applied;
        const documents = yield* repository.findDocuments(
          admitted.map(({address}) => address),
        );
        const prepared = yield* Effect.forEach(admitted, (write, index) =>
          prepareWrite(write, principal, documents[index] ?? null).pipe(
            Effect.mapError(rejectWrite(index)),
          ));
        const appliedAt = DateTime.formatIso(now);
        const receipt = {
          existed: prepared.map(({stored}) => stored !== null),
          idempotencyKey,
          inputDigest,
        };
        const firstRevision = yield* repository.applyDocumentBatch({
          ...batchChanges(prepared, principal),
          appliedAt,
          artifactId,
          authorizedByPrincipalId: principal.authorizedByPrincipalId,
          declarationHash: runtime.declarationHash,
          expireReceiptsBefore: receiptsStartAt,
          limits,
          principalId: principal.id,
          projectId: artifact.projectId,
          receipt,
          visitorId: dependencies.ids.visitorId(),
        }).pipe(
          Effect.catchTag("DataQuotaExceeded", (failure) =>
            Effect.flatMap(findSpace(artifactId), (space) =>
              Effect.fail(rejectWrite(findQuotaExcess(prepared, space))(failure)))),
        );
        return firstRevision === null
          ? null
          : batchResult(writes, {...receipt, appliedAt, firstRevision}, false);
      }));
    },
  );

  const deleteDocument = Effect.fn("ArtifactDataService.deleteDocument")(
    function*(command: ChangeDocumentCommand) {
      const {principal} = command;
      const artifact = yield* requireChangeableArtifact(command, 1);
      yield* requireExpectedRevision(command);
      const address = yield* selectDocument(command);
      return yield* untilApplied(Effect.gen(function*() {
        const runtime = yield* requireRuntime(command, artifact);
        const permissions = permissionsFor(command, artifact, runtime);
        if (!permissions.declared && permissions.delete === documentReach.none) {
          return yield* notDeclared(command.scope);
        }
        const stored = yield* repository.findDocument(address);
        yield* requireReach(permissions.delete, principal, stored);
        if (stored === null) return {existed: false};
        yield* requireRevision(command.expectedRevision, stored);
        const deleted = yield* repository.deleteDocument({
          action: stored.authorPrincipalId === principal.id
            ? null
            : {
              authorizedByPrincipalId: principal.authorizedByPrincipalId,
              principalId: principal.id,
            },
          address,
          declarationHash: runtime.declarationHash,
          deletedAt: DateTime.formatIso(yield* dependencies.clock.now),
          expectedRevision: stored.document.revision,
          projectId: artifact.projectId,
        });
        return deleted ? {existed: true} : null;
      }));
    },
  );

  return ArtifactDataService.of({
    applyBatch,
    deleteDocument,
    describeRules: findRules,
    describeUsage: findUsage,
    findLastRevision: repository.findLastRevision,
    getDocument,
    getPublicDocument,
    identifyCaller,
    listChanges,
    listCollections,
    listDocuments,
    listPublicChanges,
    listPublicDocuments,
    listStoredData,
    queryDocuments,
    queryPublicDocuments,
    writeDocument,
  });
}

/** One write of a batch that the declaration allows. */
interface AdmittedWrite {
  readonly address: DocumentAddress;
  readonly permissions: CollectionPermissions;
  readonly write: BatchWrite;
}

/** One write of a batch with everything that the database needs. */
interface PreparedWrite extends BatchWriteUsage {
  readonly address: DocumentAddress;
  readonly stored: StoredDocument | null;
  /** Null for a deletion. */
  readonly valueJson: string | null;
}

/** Separate the deletions, and put the writes that release space first. */
function batchChanges(
  prepared: readonly PreparedWrite[],
  principal: Principal,
): Pick<ApplyDocumentBatch, "deletions" | "writes"> {
  const deletions = prepared.flatMap(({address, sizeBytes, stored}) =>
    sizeBytes !== null || stored === null ? [] : [{
      address,
      expectedRevision: stored.document.revision,
      recordsAction: stored.authorPrincipalId !== principal.id,
    }]
  );
  let count = 0;
  const writes = prepared.flatMap((write) => {
    const {address, sizeBytes, stored, valueJson} = write;
    if (sizeBytes === null || valueJson === null) return [];
    const revisionOffset = count;
    count += 1;
    return [{
      added: addedBytes(write),
      address,
      expectedRevision: stored?.document.revision ?? null,
      revisionOffset,
      sizeBytes,
      valueJson,
    }];
  });
  return {
    deletions,
    writes: writes.toSorted((left, right) => left.added - right.added),
  };
}

/** The writes have consecutive revisions in their order in the batch. */
function batchResult(
  writes: readonly BatchWrite[],
  {appliedAt, existed, firstRevision}:
    Pick<AppliedDocumentBatch, "appliedAt" | "existed" | "firstRevision">,
  replayed: boolean,
): DocumentBatchResult {
  let revision = firstRevision;
  const results = writes.map(({collection, documentId, op, scope}, index) => {
    const result = {
      collection,
      existed: existed[index] ?? false,
      id: documentId,
      op,
      revision: op === batchOperations.delete ? null : revision,
      scope,
    };
    if (op !== batchOperations.delete) revision += 1;
    return result;
  });
  return {appliedAt, replayed, results};
}

/** Select the shared area, or the caller's own personal area. */
const documentArea = Effect.fnUntraced(function*(
  {artifactId, asRole, principal, scope}: ReadArtifactDataCommand,
): Effect.fn.Return<DocumentArea, DataAccessDenied> {
  if (scope === documentScopes.shared) {
    return {artifactId, ownerPrincipalId: null, scope};
  }
  if (
    principal.kind === principalKinds.service || asRole === dataRoles.public
  ) {
    return yield* new DataAccessDenied({
      message: "Only a person with an account has a personal area.",
    });
  }
  return {artifactId, ownerPrincipalId: principal.id, scope};
});

function permissionsFor(
  command: ReadArtifactDataCommand & {readonly collection: string},
  artifact: VisibleArtifact,
  {declaration}: ArtifactRuntime,
): CollectionPermissions {
  return collectionPermissions(
    command,
    effectiveRole(command, artifact),
    declaration,
  );
}

const requireRead = Effect.fnUntraced(function*(
  scope: DocumentScope,
  permissions: CollectionPermissions,
): Effect.fn.Return<void, DataAccessDenied | RuntimeNotDeclared> {
  if (!permissions.read) {
    yield* permissions.declared ? accessDenied() : notDeclared(scope);
  }
});

const requireReach = Effect.fnUntraced(function*(
  reach: DocumentReach,
  principal: Principal,
  stored: StoredDocument | null,
): Effect.fn.Return<void, DataAccessDenied> {
  if (reach === documentReach.any) return;
  if (
    reach === documentReach.own &&
    (stored === null || stored.authorPrincipalId === principal.id)
  ) {
    return;
  }
  yield* accessDenied();
});

const requireExpectedRevision = Effect.fnUntraced(function*(
  {expectedRevision, principal}: ChangeDocumentCommand,
): Effect.fn.Return<void, InvalidDocument> {
  if (expectedRevision === null && !isInteractiveSessionPrincipal(principal)) {
    yield* new InvalidDocument({
      message: "The request must state the expected revision of the document.",
    });
  }
  if (
    expectedRevision !== null &&
    (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0)
  ) {
    yield* new InvalidDocument({
      message: "The expected revision must be 0 or a positive integer.",
    });
  }
});

const requireRevision = Effect.fnUntraced(function*(
  expectedRevision: number | null,
  stored: StoredDocument | null,
): Effect.fn.Return<void, DocumentConflict> {
  const revision = stored?.document.revision ?? 0;
  if (expectedRevision === null || expectedRevision === revision) return;
  yield* new DocumentConflict({
    message: stored === null
      ? "The document does not exist."
      : `The document has revision ${revision}.`,
  });
});

/** Digest the input of a write. The key is already specific to one document. */
function writeInputDigest(
  {expectedRevision, mode}: WriteDocumentCommand,
  value: DocumentValue,
): string {
  return createHash("sha256")
    .update(JSON.stringify({expectedRevision, mode, value}))
    .digest("hex");
}

/**
 * Decide whether a write is a retry of the last write of the document. The key
 * of another principal has no meaning for the caller, so it never matches.
 */
const isLastWrite = Effect.fnUntraced(function*(
  writeKey: DocumentWriteKey | null,
  principal: Principal,
  {lastWriteKey, lastWriterPrincipalId}: StoredDocument,
): Effect.fn.Return<boolean, IdempotencyConflict> {
  if (
    writeKey === null || lastWriterPrincipalId !== principal.id ||
    lastWriteKey?.idempotencyKey !== writeKey.idempotencyKey
  ) {
    return false;
  }
  if (lastWriteKey.inputDigest !== writeKey.inputDigest) {
    return yield* new IdempotencyConflict({
      message: "The idempotency key was already used with different input.",
    });
  }
  return true;
});

function nextValue(
  command: WriteDocumentCommand,
  stored: StoredDocument | null,
  value: DocumentValue,
): DocumentValue {
  return command.mode === documentWriteModes.merge
    ? mergeDocumentValue(stored?.document.value ?? {}, value)
    : value;
}

const parsePageRequest = Effect.fnUntraced(function*(
  {after, limit}: DocumentPageRequest,
): Effect.fn.Return<DocumentPageRequest, InvalidDocument | InvalidPagination> {
  const parsedAfter = after === null ? null : yield* parseDocumentId(after);
  if (
    !Number.isInteger(limit) || limit < 1 || limit > maximumDocumentPageSize
  ) {
    return yield* new InvalidPagination({
      message: `A page can have 1 to ${maximumDocumentPageSize} documents.`,
    });
  }
  return {after: parsedAfter, limit};
});

function documentNotFound(): DocumentNotFound {
  return new DocumentNotFound({message: "The document does not exist."});
}

function notDeclared(scope: DocumentScope): RuntimeNotDeclared {
  return new RuntimeNotDeclared({
    message: scope === documentScopes.personal
      ? "The artifact does not declare a personal area."
      : "The artifact does not declare this shared collection.",
  });
}

function noDeclaration(): RuntimeNotDeclared {
  return new RuntimeNotDeclared({
    message: "The artifact has no runtime declaration.",
  });
}

function accessDenied(): DataAccessDenied {
  return new DataAccessDenied({
    message: "The access level of the collection does not allow this operation.",
  });
}

/**
 * Run one attempt of a change until it applies. An attempt returns null if the
 * document or the declaration changed after it read them.
 */
const untilApplied = Effect.fnUntraced(function*<Applied, Failure>(
  attempt: Effect.Effect<Applied | null, Failure>,
): Effect.fn.Return<Applied, DocumentConflict | Failure> {
  for (let count = 1; count <= maximumAttempts; count += 1) {
    const applied = yield* attempt;
    if (applied !== null) return applied;
    const longestPause = firstPauseMilliseconds * 2 ** count;
    yield* Effect.sleep(yield* Random.nextIntBetween(0, longestPause));
  }
  return yield* new DocumentConflict({
    message: "The document changed during the operation. Read it again.",
  });
});
