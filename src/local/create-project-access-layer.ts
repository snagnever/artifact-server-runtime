import {DateTime, Effect} from "effect";

import {
  ProjectAccessService,
  type ProjectAccessStorage,
} from "../application/project-access.js";
import {
  ArtifactRepositoryFailure,
  IdentityRepositoryFailure,
} from "../core/errors.js";
import type {IdentityRepository} from "../core/identity-ports.js";
import type {Clock} from "../core/ports.js";
import type {ProjectAccessRepository} from "../core/project-access.js";

/** Concrete adapters behind the access of projects. */
export interface ProjectAccessAdapters {
  readonly clock: Clock;
  readonly identityRepository: Pick<IdentityRepository, "findMember" | "listMembers">;
  readonly installationId: string;
  readonly projectAccess: ProjectAccessRepository;
}

const stored = <Value>(
  operation: ArtifactRepositoryFailure["operation"],
  run: () => Promise<Value>,
) => Effect.tryPromise({
  try: run,
  catch: (cause) => new ArtifactRepositoryFailure({cause, operation}),
});

/** Present the stored access of projects as effects. */
export function projectAccessStorage(
  repository: ProjectAccessRepository,
): ProjectAccessStorage {
  return {
    addPerson: (command) =>
      stored("addProjectPerson", () => repository.addPerson(command)),
    changeAccess: (command) =>
      stored("changeProjectAccess", () => repository.changeAccess(command)),
    countPublicLinks: (projectId) =>
      stored("countProjectPublicLinks", () => repository.countPublicLinks(projectId)),
    findEntry: (projectId, principalId) =>
      stored("findProjectEntry", () => repository.findEntry(projectId, principalId)),
    listPeople: (projectId) =>
      stored("listProjectPeople", () => repository.listPeople(projectId)),
    removePerson: (command) =>
      stored("removeProjectPerson", () => repository.removePerson(command)),
  };
}

/** Build the access service over the selected persistence adapters. */
export function createProjectAccessLayer(
  {clock, identityRepository, installationId, projectAccess}: ProjectAccessAdapters,
): ReturnType<typeof ProjectAccessService.layer> {
  return ProjectAccessService.layer({
    clock: {now: Effect.sync(() => DateTime.makeUnsafe(clock.now()))},
    findMember: (memberId) => Effect.tryPromise({
      try: () => identityRepository.findMember(installationId, memberId),
      catch: (cause) =>
        new IdentityRepositoryFailure({cause, operation: "findMember"}),
    }),
    listMembers: Effect.tryPromise({
      try: () => identityRepository.listMembers(installationId),
      catch: (cause) =>
        new IdentityRepositoryFailure({cause, operation: "listMembers"}),
    }),
    storage: projectAccessStorage(projectAccess),
  });
}
