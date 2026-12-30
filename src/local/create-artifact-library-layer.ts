import {DateTime, Effect} from "effect";

import {ArtifactLibraryService} from "../application/artifact-library.js";
import type {ArtifactLibraryRepository} from "../core/artifact-library.js";
import {ArtifactRepositoryFailure} from "../core/errors.js";
import type {Clock, IdGenerator} from "../core/ports.js";

/** Concrete adapters behind folders and pins. */
export interface ArtifactLibraryAdapters {
  readonly clock: Clock;
  readonly ids: Pick<IdGenerator, "folderId">;
  readonly library: ArtifactLibraryRepository;
}

/** Build the library service over the selected persistence adapter. */
export function createArtifactLibraryLayer(
  {clock, ids, library}: ArtifactLibraryAdapters,
): ReturnType<typeof ArtifactLibraryService.layer> {
  return ArtifactLibraryService.layer({
    clock: {now: Effect.sync(() => DateTime.makeUnsafe(clock.now()))},
    ids,
    storage: {
      createFolder: (command) =>
        storageEffect("createFolder", () => library.createFolder(command)),
      deleteFolder: (command) =>
        storageEffect("deleteFolder", () => library.deleteFolder(command)),
      findFolder: (projectId, folderId) =>
        storageEffect("findFolder", () => library.findFolder(projectId, folderId)),
      findPlacement: (artifactId, principalId) => storageEffect(
        "findArtifactPlacement",
        () => library.findPlacement(artifactId, principalId),
      ),
      listFolders: (projectId, restrictedScope) => storageEffect(
        "listFolders",
        () => library.listFolders(projectId, restrictedScope),
      ),
      moveArtifact: (command) =>
        storageEffect("moveArtifact", () => library.moveArtifact(command)),
      renameArtifact: (command) =>
        storageEffect("renameArtifact", () => library.renameArtifact(command)),
      renameFolder: (command) =>
        storageEffect("renameFolder", () => library.renameFolder(command)),
      setIcon: (command) =>
        storageEffect("setArtifactIcon", () => library.setIcon(command)),
      setPin: (command) =>
        storageEffect("setArtifactPin", () => library.setPin(command)),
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
