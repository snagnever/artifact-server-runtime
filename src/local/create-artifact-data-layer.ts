import {DateTime, Effect} from "effect";

import {ArtifactDataService} from "../application/artifact-data.js";
import type {DocumentLimits} from "../core/artifact-data.js";
import {
  ArtifactRepositoryFailure,
  DataQuotaExceeded,
} from "../core/errors.js";
import type {
  ArtifactDataRepository,
  ArtifactRuntimeRepository,
  Clock,
  IdGenerator,
} from "../core/ports.js";

/** Concrete adapters behind the documents of artifacts. */
export interface ArtifactDataAdapters {
  readonly clock: Clock;
  readonly documents: ArtifactDataRepository;
  readonly ids: Pick<IdGenerator, "visitorId">;
  readonly limits: DocumentLimits;
  readonly runtimes: Pick<ArtifactRuntimeRepository, "findRuntime">;
}

/** Build the document service over the selected persistence adapters. */
export function createArtifactDataLayer(
  {clock, documents, ids, limits, runtimes}: ArtifactDataAdapters,
): ReturnType<typeof ArtifactDataService.layer> {
  return ArtifactDataService.layer({
    clock: {now: Effect.sync(() => DateTime.makeUnsafe(clock.now()))},
    ids,
    limits,
    repository: {
      applyDocumentBatch: (command) => changeEffect(
        "applyArtifactDocumentBatch",
        () => documents.applyDocumentBatch(command),
      ),
      countDocuments: (area) => storageEffect(
        "countArtifactDocuments",
        () => documents.countDocuments(area),
      ),
      countDocumentWrites: (command) => storageEffect(
        "countArtifactDocumentWrites",
        () => documents.countDocumentWrites(command),
      ),
      deleteDocument: (command) => storageEffect(
        "deleteArtifactDocument",
        () => documents.deleteDocument(command),
      ),
      findConsent: (artifactId, principalId) => storageEffect(
        "findArtifactConsent",
        () => documents.findConsent(artifactId, principalId),
      ),
      findDocument: (address) => storageEffect(
        "findArtifactDocument",
        () => documents.findDocument(address),
      ),
      findDocumentBatch: (artifactId, principalId, idempotencyKey) => storageEffect(
        "findArtifactDocumentBatch",
        () => documents.findDocumentBatch(artifactId, principalId, idempotencyKey),
      ),
      findDocuments: (addresses) => storageEffect(
        "findArtifactDocuments",
        () => documents.findDocuments(addresses),
      ),
      findDocumentUsage: (artifactId) => storageEffect(
        "findArtifactDocumentUsage",
        () => documents.findDocumentUsage(artifactId),
      ),
      findInstallationBytes: () => storageEffect(
        "findInstallationDocumentBytes",
        () => documents.findInstallationBytes(),
      ),
      findLastRevision: (artifactId) => storageEffect(
        "findArtifactLastRevision",
        () => documents.findLastRevision(artifactId),
      ),
      findRuntime: (projectId, artifactId) => storageEffect(
        "findArtifactRuntime",
        () => runtimes.findRuntime(projectId, artifactId),
      ),
      findVisitorId: (artifactId, principalId) => storageEffect(
        "findArtifactVisitor",
        () => documents.findVisitorId(artifactId, principalId),
      ),
      listChangedCollections: (query) => storageEffect(
        "listChangedArtifactCollections",
        () => documents.listChangedCollections(query),
      ),
      listDocuments: (query) => storageEffect(
        "listArtifactDocuments",
        () => documents.listDocuments(query),
      ),
      measureCollections: (artifactId) => storageEffect(
        "measureArtifactCollections",
        () => documents.measureCollections(artifactId),
      ),
      putDocument: (command) => changeEffect(
        "putArtifactDocument",
        () => documents.putDocument(command),
      ),
    },
  });
}

/** Keep an excess of the quota apart from an unexpected failure. */
function changeEffect<Result>(
  operation: ArtifactRepositoryFailure["operation"],
  run: () => Promise<Result>,
): Effect.Effect<Result, ArtifactRepositoryFailure | DataQuotaExceeded> {
  return Effect.tryPromise({
    try: run,
    catch: (cause) => cause instanceof DataQuotaExceeded
      ? cause
      : new ArtifactRepositoryFailure({cause, operation}),
  });
}

function storageEffect<Result>(
  operation: ArtifactRepositoryFailure["operation"],
  run: () => Promise<Result>,
): Effect.Effect<Result, ArtifactRepositoryFailure> {
  return Effect.tryPromise({
    try: run,
    catch: (cause) => new ArtifactRepositoryFailure({cause, operation}),
  });
}
