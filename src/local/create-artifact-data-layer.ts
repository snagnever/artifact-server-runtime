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

/**
 * Build the document service over the selected persistence adapters.
 *
 * No server composes this layer yet. RTM-003 adds it to the application layer
 * when every deployment has an adapter for documents.
 */
export function createArtifactDataLayer(
  {clock, documents, ids, limits, runtimes}: ArtifactDataAdapters,
): ReturnType<typeof ArtifactDataService.layer> {
  return ArtifactDataService.layer({
    clock: {now: Effect.sync(() => DateTime.makeUnsafe(clock.now()))},
    ids,
    limits,
    repository: {
      countDocuments: (area) => storageEffect(
        "countArtifactDocuments",
        () => documents.countDocuments(area),
      ),
      deleteDocument: (command) => storageEffect(
        "deleteArtifactDocument",
        () => documents.deleteDocument(command),
      ),
      findDocument: (address) => storageEffect(
        "findArtifactDocument",
        () => documents.findDocument(address),
      ),
      findDocumentUsage: (artifactId) => storageEffect(
        "findArtifactDocumentUsage",
        () => documents.findDocumentUsage(artifactId),
      ),
      findRuntime: (projectId, artifactId) => storageEffect(
        "findArtifactRuntime",
        () => runtimes.findRuntime(projectId, artifactId),
      ),
      listDocuments: (query) => storageEffect(
        "listArtifactDocuments",
        () => documents.listDocuments(query),
      ),
      putDocument: (command) => Effect.tryPromise({
        try: () => documents.putDocument(command),
        catch: (cause) => cause instanceof DataQuotaExceeded
          ? cause
          : new ArtifactRepositoryFailure({cause, operation: "putArtifactDocument"}),
      }),
    },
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
