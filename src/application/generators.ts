import {createHash} from "node:crypto";

import {Context, DateTime, Effect, Layer} from "effect";

import {
  type ArtifactNotFound,
  type ArtifactRepositoryFailure,
  type AuthorizationDenied,
  type BlobStorageFailure,
  type DataQuotaExceeded,
  FileNotFound,
  FileRefused,
  FileTooLarge,
  InvalidFileInput,
  PublishConflict,
  type StagingStorageFailure,
  UploadClosed,
  UploadIncomplete,
  UploadNotFound,
  VersionNotFound,
} from "../core/errors.js";
import {
  type GeneratorFile,
  type GeneratorRepository,
  type GeneratorWarning,
  maximumGeneratorBytes,
  maximumGeneratorCommandCharacters,
  maximumGeneratorFiles,
  type SavedGenerator,
} from "../core/generator.js";
import {
  generatorFileProblem,
  generatorMediaType,
  type GeneratorProblem,
  inspectGeneratorCommand,
  inspectGeneratorFile,
} from "../core/generator-check.js";
import type {Principal} from "../core/identity.js";
import {isTextMediaType} from "../core/media-types.js";
import {type StagedUpload, uploadStatuses} from "../core/model.js";
import type {BlobByteRange, BlobWrite, StoredBlob} from "../core/ports.js";
import type {ApplicationClock} from "./application-clock.js";
import {ArtifactVisibilityService} from "./artifact-visibility.js";
import {
  type AuthorizationOperations,
  AuthorizationService,
} from "./authorization.js";
import {retryAfterBlobRemoval} from "./blob-removal-guard.js";
import {byteStream} from "./byte-stream.js";
import {
  type EncodedFilePart,
  type FilePartRequest,
  readFilePart,
  requirePartSize,
} from "./file-part.js";
import {type ManifestFailure, parseManifest} from "./parse-manifest.js";
import {
  type ProjectManagementFailure,
  ProjectManagementService,
} from "./project-management.js";
import type {StagedUploadRepositoryPort} from "./staged-upload.js";
import type {StorageSpace} from "./storage-space.js";
import {makeVersionBases} from "./version-base.js";

/** The most problems that one refusal names. */
const maximumReportedProblems = 10;

/** The caller and the artifact of one operation. */
export interface GeneratorCommand {
  readonly artifactId: string;
  readonly principal: Principal;
  readonly projectId: string | null;
}

/** Selects the generator that applies to one version. */
export interface FindGeneratorCommand extends GeneratorCommand {
  /** Null selects the current version. */
  readonly versionId: string | null;
}

/** Input for a save of the generator of the current version. */
export interface SaveGeneratorCommand extends GeneratorCommand {
  /** Null keeps the command with `keepOtherFiles`, or saves none. */
  readonly command: string | null;
  /** Null keeps the entry file, or selects the only text file. */
  readonly entryPath: string | null;
  readonly expectedCurrentVersionId: string;
  readonly files: readonly {readonly path: string; readonly text: string}[];
  /** Keep each file of the generator before this one that the call does not name. */
  readonly keepOtherFiles: boolean;
  /** An upload whose bytes arrived and that no version used. */
  readonly uploadId: string | null;
}

/** Input for one part of a file. */
export interface ReadGeneratorFileCommand
  extends FindGeneratorCommand, FilePartRequest
{
  readonly path: string;
}

/** One file of a generator, as its reader sees it. */
export interface GeneratorFileView extends GeneratorFile {
  readonly savedByYou: boolean;
}

/** A generator, as its reader sees it. */
export interface GeneratorView
  extends Omit<SavedGenerator, "files" | "versionId" | "versionNumber">
{
  readonly files: readonly GeneratorFileView[];
  /** Whether the generator was saved for the version that the caller selected. */
  readonly savedForThisVersion: boolean;
  readonly version: {readonly id: string; readonly number: number};
}

/** One part of a file with the facts of the complete file. */
export interface GeneratorFilePart extends EncodedFilePart {
  readonly file: GeneratorFileView;
  readonly versionId: string;
}

/** Persistence required by generators, as effects. */
export type GeneratorStorage = {
  readonly [Operation in keyof GeneratorRepository]: (
    ...input: Parameters<GeneratorRepository[Operation]>
  ) => Effect.Effect<
    Awaited<ReturnType<GeneratorRepository[Operation]>>,
    ArtifactRepositoryFailure
  >;
};

/** Dependencies used to construct the operations of generators. */
export interface GeneratorDependencies {
  readonly blobs: {
    readonly put: (
      write: BlobWrite,
    ) => Effect.Effect<StoredBlob, BlobStorageFailure>;
    readonly readRange: (
      file: StoredBlob,
      range: BlobByteRange,
    ) => Effect.Effect<Uint8Array, BlobStorageFailure>;
  };
  readonly clock: ApplicationClock;
  readonly staging: {
    readonly readBytes: (
      upload: Pick<StagedUpload, "id">,
      file: StagedUpload["files"][number],
    ) => Effect.Effect<Uint8Array, StagingStorageFailure>;
  };
  readonly space: Pick<StorageSpace, "requireSpace">;
  readonly storage: GeneratorStorage;
  readonly uploads: Pick<StagedUploadRepositoryPort, "findStagedUpload">;
}

/** Expected failures of the operations of generators. */
export type GeneratorFailure =
  | ArtifactNotFound
  | ArtifactRepositoryFailure
  | AuthorizationDenied
  | BlobStorageFailure
  | DataQuotaExceeded
  | FileNotFound
  | FileRefused
  | FileTooLarge
  | InvalidFileInput
  | ManifestFailure
  | ProjectManagementFailure
  | PublishConflict
  | StagingStorageFailure
  | UploadClosed
  | UploadIncomplete
  | UploadNotFound
  | VersionNotFound;

interface GeneratorOperations {
  /** Read the facts of a generator. Null if none applies to the version. */
  readonly find: (
    command: FindGeneratorCommand,
  ) => Effect.Effect<GeneratorView | null, GeneratorFailure>;
  readonly readFile: (
    command: ReadGeneratorFileCommand,
  ) => Effect.Effect<GeneratorFilePart, GeneratorFailure>;
  /** Delete the generators of all versions. The result is their number. */
  readonly remove: (
    command: GeneratorCommand,
  ) => Effect.Effect<number, GeneratorFailure>;
  readonly save: (
    command: SaveGeneratorCommand,
  ) => Effect.Effect<GeneratorView, GeneratorFailure>;
}

/** A file of this call, before the server has its bytes. */
interface NewFile<Failure> {
  readonly path: string;
  readonly read: Effect.Effect<Uint8Array, Failure>;
  readonly size: number;
}

/** A file of this call that passed each check. */
interface CheckedFile {
  readonly bytes: Uint8Array;
  readonly mediaType: string;
  readonly path: string;
  readonly sha256: string;
  readonly size: number;
}

/**
 * Keeps the files that create a page again, apart from the page.
 *
 * Only a caller that can publish a version of the artifact reads them. No page,
 * public link, download, copy, or Git history has them, because none of these
 * reads this service. The server stores the files and never runs them.
 */
export class GeneratorService extends Context.Service<
  GeneratorService,
  GeneratorOperations
>()("artifact-server/application/GeneratorService") {
  /** Construct the operations over deployment-neutral persistence. */
  static readonly layer = (
    dependencies: GeneratorDependencies,
  ): Layer.Layer<
    GeneratorService,
    never,
    ArtifactVisibilityService | AuthorizationService | ProjectManagementService
  > =>
    Layer.effect(
      GeneratorService,
      Effect.gen(function*() {
        return makeGeneratorService(
          dependencies,
          yield* AuthorizationService,
          yield* ProjectManagementService,
          yield* ArtifactVisibilityService,
        );
      }),
    );
}

function makeGeneratorService(
  {blobs, clock, space, staging, storage, uploads}: GeneratorDependencies,
  authorization: AuthorizationOperations,
  projects: ProjectManagementService["Service"],
  visibility: ArtifactVisibilityService["Service"],
): GeneratorOperations {
  const bases = makeVersionBases(authorization, projects, visibility);

  const requireEditor = Effect.fn("GeneratorService.requireEditor")(
    function*(principal: Principal) {
      yield* authorization.requireArtifactRead(principal);
      yield* authorization.requireVersionPublication(principal);
    },
  );

  const requireGenerator = Effect.fn("GeneratorService.requireGenerator")(
    function*({artifactId, principal, projectId, versionId}: FindGeneratorCommand) {
      const project = yield* bases.resolveProject(principal, projectId);
      const artifact = yield* visibility.requireArtifact(
        principal,
        project.id,
        artifactId,
      );
      yield* requireEditor(principal);
      const selected = versionId ?? artifact.currentVersionId;
      if ((yield* visibility.findVersionOf(artifact, selected)) === null) {
        return yield* new VersionNotFound({
          message: "The saved version does not exist on this artifact.",
        });
      }
      return {
        generator: yield* storage.findGenerator(artifact.id, selected),
        selected,
      };
    },
  );

  const find = Effect.fn("GeneratorService.find")(
    function*(command: FindGeneratorCommand) {
      const {generator, selected} = yield* requireGenerator(command);
      return generator === null
        ? null
        : generatorView(generator, selected, command.principal);
    },
  );

  const readFile = Effect.fn("GeneratorService.readFile")(
    function*(command: ReadGeneratorFileCommand) {
      const {generator} = yield* requireGenerator(command);
      yield* requirePartSize(command.maximumBytes);
      const file = generator?.files.find(({path}) => path === command.path);
      if (generator === null || file === undefined) {
        return yield* new FileNotFound({
          message: "The generator of this version has no file with this path.",
        });
      }
      const part = yield* readFilePart(
        file,
        command,
        isTextMediaType(file.mediaType),
        (range) => blobs.readRange(file, range),
      );
      return {
        ...part,
        file: fileView(file, command.principal),
        versionId: generator.versionId,
      };
    },
  );

  const remove = Effect.fn("GeneratorService.remove")(
    function*({artifactId, principal, projectId}: GeneratorCommand) {
      const project = yield* projects.resolveActiveProject({principal, projectId});
      const artifact = yield* visibility.requireArtifact(
        principal,
        project.id,
        artifactId,
      );
      yield* requireEditor(principal);
      return yield* storage.deleteGenerators(project.id, artifact.id);
    },
  );

  const uploadedFiles = Effect.fn("GeneratorService.uploadedFiles")(
    function*(
      projectId: string,
      uploadId: string,
      principalId: string,
    ) {
      const upload = yield* uploads.findStagedUpload(projectId, uploadId, principalId);
      if (upload === null) {
        return yield* new UploadNotFound({
          message: "The staged upload does not exist.",
        });
      }
      if (upload.status !== uploadStatuses.open) {
        return yield* new UploadClosed({
          message: "A version already uses the files of this upload. Create another upload.",
        });
      }
      if (upload.files.some(({uploadedAt}) => uploadedAt === null)) {
        return yield* new UploadIncomplete({
          message: "Every declared upload file must be verified before the save.",
        });
      }
      return upload.files.map((file): NewFile<StagingStorageFailure> => ({
        path: file.entry.path,
        read: staging.readBytes(upload, file),
        size: file.entry.size,
      }));
    },
  );

  const save = Effect.fn("GeneratorService.save")(
    function*(command: SaveGeneratorCommand) {
      const {artifactId, expectedCurrentVersionId, principal} = command;
      const project = yield* projects.resolveActiveProject({
        principal,
        projectId: command.projectId,
      });
      const base = yield* bases.require({
        artifactId,
        expectedCurrentVersionId,
        principal,
        projectId: project.id,
      });
      yield* requireEditor(principal);
      if (!base.current) return yield* notCurrent();

      const sent: readonly NewFile<StagingStorageFailure>[] = [
        ...command.files.map(textFile),
        ...(command.uploadId === null
          ? []
          : yield* uploadedFiles(project.id, command.uploadId, principal.id)),
      ];
      const before = yield* storage.findGenerator(artifactId, expectedCurrentVersionId);
      const replaced = new Set(sent.map(({path}) => path));
      const kept = command.keepOtherFiles
        ? before?.files.filter(({path}) => !replaced.has(path)) ?? []
        : [];
      yield* requireTotalSize([...sent, ...kept]);
      yield* refuseProblems(sent.map(({path, size}) => generatorFileProblem(path, size)));
      const checked = yield* checkFiles(sent);

      const files = [
        ...kept,
        ...checked.files.map(({bytes: _bytes, ...file}) => ({
          ...file,
          // The same bytes keep the person who first saved them.
          savedBy: before?.files.find(({path, sha256}) =>
            path === file.path && sha256 === file.sha256
          )?.savedBy ?? {name: principal.displayName, principalId: principal.id},
        })),
      ];
      const inherited = command.keepOtherFiles ? before : null;
      const startCommand = yield* checkCommand(
        command.command ?? inherited?.command ?? null,
      );
      const entryPath = yield* requireEntryPath(
        files,
        command.entryPath,
        inherited?.entryPath ?? null,
      );
      const manifest = yield* parseManifest({entryPath, files, routingMode: "static"});

      const keptPaths = new Set(kept.map(({path}) => path));
      const content = {
        command: startCommand.command,
        entryPath: manifest.entryPath,
        files: files.toSorted((left, right) => left.path < right.path ? -1 : 1),
        savedAt: DateTime.formatIso(yield* clock.now),
        warnings: [
          ...startCommand.warnings,
          ...(before?.warnings ?? []).filter(({path}) =>
            path !== null && keptPaths.has(path)
          ),
          ...checked.warnings,
        ],
      };
      const {version} = base.saved;
      yield* space.requireSpace({
        bytes: checked.files.reduce((total, {size}) => total + size, 0),
        files: 0,
      });
      const saved = yield* retryAfterBlobRemoval(Effect.forEach(
        checked.files,
        ({bytes, sha256, size}) => blobs.put({body: byteStream(bytes), sha256, size}),
        {concurrency: 4, discard: true},
      ).pipe(Effect.andThen(storage.saveGenerator({
        ...content,
        artifactId,
        projectId: project.id,
        versionId: version.id,
      }))));
      if (!saved) return yield* notCurrent();
      return generatorView(
        {...content, versionId: version.id, versionNumber: version.number},
        version.id,
        principal,
      );
    },
  );

  return GeneratorService.of({find, readFile, remove, save});
}

/** Read each new file and check its content. Nothing is stored before all pass. */
const checkFiles = Effect.fnUntraced(function*<Failure>(
  sent: readonly NewFile<Failure>[],
) {
  const inspected = yield* Effect.forEach(sent, ({path, read}) =>
    Effect.map(read, (bytes) => ({
      ...inspectGeneratorFile(path, bytes),
      file: {
        bytes,
        mediaType: generatorMediaType(path) ?? "text/plain; charset=utf-8",
        path,
        sha256: createHash("sha256").update(bytes).digest("hex"),
        size: bytes.byteLength,
      } satisfies CheckedFile,
    })));
  yield* refuseProblems(inspected.map(({problem}) => problem));
  return {
    files: inspected.map(({file}): CheckedFile => file),
    warnings: inspected.flatMap(({warnings}) => warnings),
  };
});

const checkCommand = Effect.fnUntraced(function*(
  value: string | null,
): Effect.fn.Return<
  {
    readonly command: string | null;
    readonly warnings: readonly GeneratorWarning[];
  },
  FileRefused | FileTooLarge | InvalidFileInput
> {
  const command = value?.trim() ?? "";
  if (command === "") return {command: null, warnings: []};
  if (
    command.length > maximumGeneratorCommandCharacters ||
    /\p{Cc}/u.test(command)
  ) {
    return yield* new InvalidFileInput({
      message:
        `The command must be one line of at most ${maximumGeneratorCommandCharacters} characters.`,
    });
  }
  const {problem, warnings} = inspectGeneratorCommand(command);
  yield* refuseProblems([problem]);
  return {command, warnings};
});

function requireTotalSize(
  files: readonly {readonly size: number}[],
): Effect.Effect<void, FileTooLarge | InvalidFileInput> {
  if (files.length === 0 || files.length > maximumGeneratorFiles) {
    return Effect.fail(new InvalidFileInput({
      message: `A generator must have 1 to ${maximumGeneratorFiles} files.`,
    }));
  }
  return files.reduce((total, {size}) => total + size, 0) > maximumGeneratorBytes
    ? Effect.fail(new FileTooLarge({
      message: `The files of a generator can have at most ${maximumGeneratorBytes} bytes together.`,
    }))
    : Effect.void;
}

/** Fail with all problems together, so that an agent corrects them one time. */
function refuseProblems(
  candidates: readonly (GeneratorProblem | null)[],
): Effect.Effect<void, FileRefused | FileTooLarge> {
  const problems = candidates.filter((problem) => problem !== null);
  if (problems.length === 0) return Effect.void;
  const message = [
    "The server saved nothing.",
    ...problems.slice(0, maximumReportedProblems).map((problem) => problem.message),
  ].join(" ");
  return Effect.fail(problems.every(({kind}) => kind === "too_large")
    ? new FileTooLarge({message})
    : new FileRefused({message}));
}

function requireEntryPath(
  files: readonly GeneratorFile[],
  requested: string | null,
  inherited: string | null,
): Effect.Effect<string, InvalidFileInput> {
  const texts = files.filter(({mediaType}) => isTextMediaType(mediaType));
  const [only] = texts;
  const entryPath = requested ??
    texts.find(({path}) => path === inherited)?.path ??
    (texts.length === 1 ? only?.path : undefined);
  return entryPath !== undefined && texts.some(({path}) => path === entryPath)
    ? Effect.succeed(entryPath)
    : Effect.fail(new InvalidFileInput({
      message: "entryPath must name the text file that starts the generator.",
    }));
}

function textFile(
  {path, text}: {readonly path: string; readonly text: string},
): NewFile<never> {
  const bytes = new TextEncoder().encode(text);
  return {path, read: Effect.succeed(bytes), size: bytes.byteLength};
}

function notCurrent(): Effect.Effect<never, PublishConflict> {
  return Effect.fail(new PublishConflict({
    message: "The expected version is no longer the current version of the artifact.",
  }));
}

function fileView(file: GeneratorFile, principal: Principal): GeneratorFileView {
  return {...file, savedByYou: file.savedBy.principalId === principal.id};
}

function generatorView(
  {files, versionId, versionNumber, ...generator}: SavedGenerator,
  selectedVersionId: string,
  principal: Principal,
): GeneratorView {
  return {
    ...generator,
    files: files.map((file) => fileView(file, principal)),
    savedForThisVersion: versionId === selectedVersionId,
    version: {id: versionId, number: versionNumber},
  };
}
