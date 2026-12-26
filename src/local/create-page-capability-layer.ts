import {Effect, Layer} from "effect";

import {ArtifactCapabilityService} from "../application/artifact-capability.js";
import {ArtifactPeopleService} from "../application/artifact-people.js";
import {
  type UploadedFileDependencies,
  UploadedFileService,
} from "../application/uploaded-files.js";
import {
  ArtifactRepositoryFailure,
  DataQuotaExceeded,
  IdentityRepositoryFailure,
} from "../core/errors.js";
import type {IdentityRepository} from "../core/identity-ports.js";
import type {
  ArtifactDataRepository,
  ArtifactRuntimeRepository,
  UploadedFileRepository,
} from "../core/ports.js";

/** Concrete adapters behind the capabilities of a page. */
export interface PageCapabilityAdapters {
  readonly documents: ArtifactDataRepository;
  readonly files: UploadedFileRepository;
  readonly fileSupport: Omit<UploadedFileDependencies, "repository">;
  readonly identityRepository: IdentityRepository;
  readonly installationId: string;
  readonly runtimes: Pick<ArtifactRuntimeRepository, "findRuntime">;
}

/** Build the capability services over the selected persistence adapters. */
export function createPageCapabilityLayer(
  {
    documents,
    files,
    fileSupport,
    identityRepository,
    installationId,
    runtimes,
  }: PageCapabilityAdapters,
) {
  const findRuntime = (projectId: string, artifactId: string) => storageEffect(
    "findArtifactRuntime",
    () => runtimes.findRuntime(projectId, artifactId),
  );
  const capabilityLayer = ArtifactCapabilityService.layer({
    findConsent: (artifactId, principalId) => storageEffect(
      "findArtifactConsent",
      () => documents.findConsent(artifactId, principalId),
    ),
    findRuntime,
  });
  const peopleLayer = ArtifactPeopleService.layer({
    findMember: (memberId) => identityEffect(
      "findMember",
      () => identityRepository.findMember(installationId, memberId),
    ),
    listAcceptedVisitors: (artifactId, declarationHash) => storageEffect(
      "listArtifactAcceptedVisitors",
      () => documents.listAcceptedVisitors(artifactId, declarationHash),
    ),
    listMembers: identityEffect(
      "listMembers",
      () => identityRepository.listMembers(installationId),
    ),
  });
  const fileLayer = UploadedFileService.layer({
    ...fileSupport,
    repository: {
      completeFile: (artifactId, fileId, completedAt) => storageEffect(
        "completeUploadedFile",
        () => files.completeFile(artifactId, fileId, completedAt),
      ),
      deleteFile: (artifactId, fileId) => storageEffect(
        "deleteUploadedFile",
        () => files.deleteFile(artifactId, fileId),
      ),
      findFile: (artifactId, fileId) => storageEffect(
        "findUploadedFile",
        () => files.findFile(artifactId, fileId),
      ),
      findReservation: (artifactId, fileId) => storageEffect(
        "findUploadedFileReservation",
        () => files.findReservation(artifactId, fileId),
      ),
      findRuntime,
      listFiles: (artifactId, after, limit) => storageEffect(
        "listUploadedFiles",
        () => files.listFiles(artifactId, after, limit),
      ),
      reserveFile: (command) => Effect.tryPromise({
        try: () => files.reserveFile(command),
        catch: (cause) => cause instanceof DataQuotaExceeded
          ? cause
          : new ArtifactRepositoryFailure({cause, operation: "reserveUploadedFile"}),
      }),
    },
  });
  return Layer.mergeAll(peopleLayer, fileLayer).pipe(
    Layer.provideMerge(capabilityLayer),
  );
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

function identityEffect<Result>(
  operation: IdentityRepositoryFailure["operation"],
  run: () => Promise<Result>,
): Effect.Effect<Result, IdentityRepositoryFailure> {
  return Effect.tryPromise({
    try: run,
    catch: (cause) => new IdentityRepositoryFailure({cause, operation}),
  });
}
