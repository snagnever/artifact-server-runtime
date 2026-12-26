import {Effect, Layer} from "effect";

import {ArtifactCapabilityService} from "../application/artifact-capability.js";
import {ArtifactPeopleService} from "../application/artifact-people.js";
import {
  ArtifactRepositoryFailure,
  IdentityRepositoryFailure,
} from "../core/errors.js";
import type {IdentityRepository} from "../core/identity-ports.js";
import type {
  ArtifactDataRepository,
  ArtifactRuntimeRepository,
} from "../core/ports.js";

/** Concrete adapters behind the capabilities of a page. */
export interface PageCapabilityAdapters {
  readonly documents: ArtifactDataRepository;
  readonly identityRepository: IdentityRepository;
  readonly installationId: string;
  readonly runtimes: Pick<ArtifactRuntimeRepository, "findRuntime">;
}

/** Build the capability services over the selected persistence adapters. */
export function createPageCapabilityLayer(
  {documents, identityRepository, installationId, runtimes}: PageCapabilityAdapters,
) {
  const capabilityLayer = ArtifactCapabilityService.layer({
    findConsent: (artifactId, principalId) => storageEffect(
      "findArtifactConsent",
      () => documents.findConsent(artifactId, principalId),
    ),
    findRuntime: (projectId, artifactId) => storageEffect(
      "findArtifactRuntime",
      () => runtimes.findRuntime(projectId, artifactId),
    ),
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
  return peopleLayer.pipe(Layer.provideMerge(capabilityLayer));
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
