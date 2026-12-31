import {Context, DateTime, Effect, Layer} from "effect";

import {
  type ArtifactFolder,
  type ArtifactLibraryRepository,
  type ArtifactPlacement,
  type FolderNameOutcome,
  type ListedFolder,
  maximumFolderNameLength,
  maximumPinnedArtifacts,
  maximumProjectFolders,
} from "../core/artifact-library.js";
import type {ArtifactStatisticsRepository} from "../core/artifact-statistics.js";
import type {ArtifactTemplateRepository} from "../core/artifact-template.js";
import type {AiConnectionRepository} from "../core/ai-connections.js";
import type {AppearanceRepository} from "../core/appearance.js";
import type {DesignSystemRepository} from "../core/design-system.js";
import type {ArtifactPicture} from "../core/drawn-icon.js";
import type {GeneratorRepository} from "../core/generator.js";
import type {PageReportRepository} from "../core/page-report.js";
import {
  type ArtifactNotFound,
  type ArtifactRepositoryFailure,
  type AuthorizationDenied,
  FolderNameTaken,
  FolderNotFound,
  type InvalidArtifactIcon,
  type InvalidArtifactName,
  InvalidFolderName,
  LibraryLimitReached,
} from "../core/errors.js";
import type {Principal} from "../core/identity.js";
import type {IdGenerator} from "../core/ports.js";
import type {ApplicationClock} from "./application-clock.js";
import {parseChosenIcon} from "./artifact-icons.js";
import {normalizeArtifactSearchText} from "./artifact-tags.js";
import {ArtifactVisibilityService} from "./artifact-visibility.js";
import {
  type AuthorizationOperations,
  AuthorizationService,
} from "./authorization.js";
import {
  type ProjectManagementFailure,
  ProjectManagementService,
} from "./project-management.js";
import {parseArtifactName} from "./publish-artifact.js";

const whitespace = /\s+/gu;
// eslint-disable-next-line no-control-regex
const controlCharacter = /[\u0000-\u001f\u007f-\u009f]/u;

/** The caller and the project of one library operation. */
export interface LibraryCommand {
  readonly principal: Principal;
  readonly projectId: string | null;
}

/** Input for an operation on one folder. */
export interface FolderCommand extends LibraryCommand {
  readonly folderId: string;
}

/** Input for an operation on the library state of one artifact. */
export interface LibraryArtifactCommand extends LibraryCommand {
  readonly artifactId: string;
}

/** Persistence required by the library, as effects. */
export type ArtifactLibraryStorage = {
  readonly [Operation in Exclude<
    keyof ArtifactLibraryRepository,
    keyof (
      & AiConnectionRepository
      & AppearanceRepository
      & ArtifactStatisticsRepository
      & ArtifactTemplateRepository
      & DesignSystemRepository
      & GeneratorRepository
      & PageReportRepository
    )
  >]: (
    ...input: Parameters<ArtifactLibraryRepository[Operation]>
  ) => Effect.Effect<
    Awaited<ReturnType<ArtifactLibraryRepository[Operation]>>,
    ArtifactRepositoryFailure
  >;
};

/** Dependencies used to construct the library operations. */
export interface ArtifactLibraryDependencies {
  readonly clock: ApplicationClock;
  readonly ids: Pick<IdGenerator, "folderId">;
  readonly storage: ArtifactLibraryStorage;
}

/** Expected failures of the library operations. */
export type ArtifactLibraryFailure =
  | ArtifactNotFound
  | ArtifactRepositoryFailure
  | AuthorizationDenied
  | FolderNameTaken
  | FolderNotFound
  | InvalidArtifactIcon
  | InvalidArtifactName
  | InvalidFolderName
  | LibraryLimitReached
  | ProjectManagementFailure;

interface ArtifactLibraryOperations {
  readonly createFolder: (
    command: LibraryCommand & {readonly name: string},
  ) => Effect.Effect<ArtifactFolder, ArtifactLibraryFailure>;
  readonly deleteFolder: (
    command: FolderCommand,
  ) => Effect.Effect<void, ArtifactLibraryFailure>;
  readonly getPlacement: (
    command: LibraryArtifactCommand,
  ) => Effect.Effect<ArtifactPlacement, ArtifactLibraryFailure>;
  readonly listFolders: (
    command: LibraryCommand,
  ) => Effect.Effect<readonly ListedFolder[], ArtifactLibraryFailure>;
  /** Change the name of the artifact, and answer the stored name. */
  readonly renameArtifact: (
    command: LibraryArtifactCommand & {readonly name: string},
  ) => Effect.Effect<string, ArtifactLibraryFailure>;
  readonly renameFolder: (
    command: FolderCommand & {readonly name: string},
  ) => Effect.Effect<ArtifactFolder, ArtifactLibraryFailure>;
  /** Put the artifact in a folder, or in no folder if the ID is null. */
  readonly setFolder: (
    command: LibraryArtifactCommand & {readonly folderId: string | null},
  ) => Effect.Effect<ArtifactPlacement, ArtifactLibraryFailure>;
  /** Choose a name of the icon list or an SVG for the artifact, or remove the choice with null. */
  readonly setIcon: (
    command: LibraryArtifactCommand & {readonly icon: string | null},
  ) => Effect.Effect<ArtifactPicture | null, ArtifactLibraryFailure>;
  readonly setPinned: (
    command: LibraryArtifactCommand & {readonly pinned: boolean},
  ) => Effect.Effect<ArtifactPlacement, ArtifactLibraryFailure>;
}

/** Owns folders, pins, chosen icons, and new names. None of them changes who can read an artifact. */
export class ArtifactLibraryService extends Context.Service<
  ArtifactLibraryService,
  ArtifactLibraryOperations
>()("artifact-server/application/ArtifactLibraryService") {
  /** Construct the library operations over deployment-neutral persistence. */
  static readonly layer = (
    dependencies: ArtifactLibraryDependencies,
  ): Layer.Layer<
    ArtifactLibraryService,
    never,
    ArtifactVisibilityService | AuthorizationService | ProjectManagementService
  > =>
    Layer.effect(
      ArtifactLibraryService,
      Effect.gen(function*() {
        return makeArtifactLibraryService(
          dependencies,
          yield* AuthorizationService,
          yield* ProjectManagementService,
          yield* ArtifactVisibilityService,
        );
      }),
    );
}

function makeArtifactLibraryService(
  {clock, ids, storage}: ArtifactLibraryDependencies,
  authorization: AuthorizationOperations,
  projects: ProjectManagementService["Service"],
  visibility: ArtifactVisibilityService["Service"],
): ArtifactLibraryOperations {
  const resolveProject = ({principal, projectId}: LibraryCommand) =>
    projectId === null
      ? projects.resolveActiveProject({principal, projectId})
      : projects.getProject({principal, projectId});

  const requireArtifact = Effect.fn("ArtifactLibraryService.requireArtifact")(
    function*(command: LibraryArtifactCommand) {
      const project = yield* resolveProject(command);
      return yield* visibility.requireArtifact(
        command.principal,
        project.id,
        command.artifactId,
      );
    },
  );

  const authorOf = Effect.fnUntraced(function*(principal: Principal) {
    return {
      authorizedByPrincipalId: principal.authorizedByPrincipalId,
      changedAt: DateTime.formatIso(yield* clock.now),
      principalId: principal.id,
    };
  });

  /** The right to change the tags of an artifact is also the right to folders. */
  const prepareFolderChange = Effect.fnUntraced(function*(command: LibraryCommand) {
    yield* authorization.requireArtifactManagement(command.principal);
    const project = yield* resolveProject(command);
    return {author: yield* authorOf(command.principal), projectId: project.id};
  });

  const createFolder = Effect.fn("ArtifactLibraryService.createFolder")(
    function*(command: LibraryCommand & {readonly name: string}) {
      const {author, projectId} = yield* prepareFolderChange(command);
      const name = yield* parseFolderName(command.name);
      return yield* savedFolder(yield* storage.createFolder({
        author,
        folder: {createdAt: author.changedAt, id: ids.folderId(), name, projectId},
        maximumFolders: maximumProjectFolders,
        nameKey: normalizeArtifactSearchText(name),
      }));
    },
  );

  const renameArtifact = Effect.fn("ArtifactLibraryService.renameArtifact")(
    function*(command: LibraryArtifactCommand & {readonly name: string}) {
      const artifact = yield* requireArtifact(command);
      yield* authorization.requireArtifactManagement(command.principal);
      const name = yield* parseArtifactName(command.name);
      yield* storage.renameArtifact({
        artifactId: artifact.id,
        name,
        projectId: artifact.projectId,
        searchName: normalizeArtifactSearchText(name),
      });
      return name;
    },
  );

  const renameFolder = Effect.fn("ArtifactLibraryService.renameFolder")(
    function*(command: FolderCommand & {readonly name: string}) {
      const {author, projectId} = yield* prepareFolderChange(command);
      const name = yield* parseFolderName(command.name);
      return yield* savedFolder(yield* storage.renameFolder({
        author,
        folderId: command.folderId,
        name,
        nameKey: normalizeArtifactSearchText(name),
        projectId,
      }));
    },
  );

  const deleteFolder = Effect.fn("ArtifactLibraryService.deleteFolder")(
    function*(command: FolderCommand) {
      const {author, projectId} = yield* prepareFolderChange(command);
      const {folderId} = command;
      const deleted = yield* storage.deleteFolder({author, folderId, projectId});
      yield* deleted ? Effect.void : Effect.fail(folderNotFound());
    },
  );

  const listFolders = Effect.fn("ArtifactLibraryService.listFolders")(
    function*(command: LibraryCommand) {
      yield* authorization.requireArtifactListing(command.principal);
      const project = yield* resolveProject(command);
      return yield* storage.listFolders(
        project.id,
        visibility.listingScope(command.principal),
      );
    },
  );

  const getPlacement = Effect.fn("ArtifactLibraryService.getPlacement")(
    function*(command: LibraryArtifactCommand) {
      const artifact = yield* requireArtifact(command);
      yield* authorization.requireArtifactRead(command.principal);
      return yield* storage.findPlacement(artifact.id, command.principal.id);
    },
  );

  const setFolder = Effect.fn("ArtifactLibraryService.setFolder")(
    function*(command: LibraryArtifactCommand & {readonly folderId: string | null}) {
      const {principal} = command;
      const artifact = yield* requireArtifact(command);
      yield* authorization.requireArtifactManagement(principal);
      const moved = yield* storage.moveArtifact({
        artifactId: artifact.id,
        author: yield* authorOf(principal),
        folderId: command.folderId,
        projectId: artifact.projectId,
      });
      if (!moved) return yield* folderNotFound();
      return yield* storage.findPlacement(artifact.id, principal.id);
    },
  );

  const setIcon = Effect.fn("ArtifactLibraryService.setIcon")(
    function*(command: LibraryArtifactCommand & {readonly icon: string | null}) {
      const artifact = yield* requireArtifact(command);
      yield* authorization.requireArtifactManagement(command.principal);
      const icon = yield* parseChosenIcon(command.icon);
      yield* storage.setIcon({
        artifactId: artifact.id,
        icon,
        projectId: artifact.projectId,
      });
      return icon;
    },
  );

  const setPinned = Effect.fn("ArtifactLibraryService.setPinned")(
    function*(command: LibraryArtifactCommand & {readonly pinned: boolean}) {
      const {pinned, principal} = command;
      const artifact = yield* requireArtifact(command);
      yield* authorization.requireArtifactRead(principal);
      const saved = yield* storage.setPin({
        artifactId: artifact.id,
        maximumPins: maximumPinnedArtifacts,
        pinned,
        pinnedAt: DateTime.formatIso(yield* clock.now),
        principalId: principal.id,
        projectId: artifact.projectId,
        restrictedScope: visibility.listingScope(principal),
      });
      if (!saved) {
        return yield* new LibraryLimitReached({
          message:
            `You can pin at most ${maximumPinnedArtifacts} artifacts. Remove a pin first.`,
        });
      }
      return yield* storage.findPlacement(artifact.id, principal.id);
    },
  );

  return ArtifactLibraryService.of({
    createFolder,
    deleteFolder,
    getPlacement,
    listFolders,
    renameArtifact,
    renameFolder,
    setFolder,
    setIcon,
    setPinned,
  });
}

function folderNotFound(): FolderNotFound {
  return new FolderNotFound({message: "The project has no such folder."});
}

function savedFolder(
  outcome: FolderNameOutcome,
): Effect.Effect<
  ArtifactFolder,
  FolderNameTaken | FolderNotFound | LibraryLimitReached
> {
  if (outcome.kind === "saved") return Effect.succeed(outcome.folder);
  if (outcome.kind === "not_found") return Effect.fail(folderNotFound());
  if (outcome.kind === "limit_reached") {
    return Effect.fail(new LibraryLimitReached({
      message: `A project can have at most ${maximumProjectFolders} folders.`,
    }));
  }
  return Effect.fail(new FolderNameTaken({
    message: `The folder ${outcome.folder.id} of this project already has this name.`,
  }));
}

function parseFolderName(input: string): Effect.Effect<string, InvalidFolderName> {
  const name = input.normalize("NFC").trim().replace(whitespace, " ");
  const {length} = Array.from(name);
  return length >= 1 && length <= maximumFolderNameLength &&
      name.isWellFormed() && !controlCharacter.test(name)
    ? Effect.succeed(name)
    : Effect.fail(new InvalidFolderName({
      message:
        `A folder name must have 1 to ${maximumFolderNameLength} characters and no control characters.`,
    }));
}
