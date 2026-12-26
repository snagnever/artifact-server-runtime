import {Context, Effect, Layer} from "effect";

import {
  type BlobStorageFailure,
  FileAlreadyExists,
  FileNotFound,
  InvalidFileInput,
  VersionNotFound,
} from "../core/errors.js";
import type {Principal} from "../core/identity.js";
import {isTextMediaType} from "../core/media-types.js";
import type {
  ArtifactVersion,
  ManifestEntry,
  PublishedVersion,
} from "../core/model.js";
import type {BlobByteRange} from "../core/ports.js";
import {maximumCopiedFiles} from "../core/publishing-limits.js";
import {ArtifactVisibilityService} from "./artifact-visibility.js";
import {
  type AuthorizationOperations,
  AuthorizationService,
} from "./authorization.js";
import {
  type ProjectManagementFailure,
  ProjectManagementService,
} from "./project-management.js";
import {
  type PublishArtifactFailure,
  PublishArtifactService,
} from "./publish-artifact.js";
import {
  type EncodedFilePart,
  readFilePart,
  requirePartSize,
} from "./file-part.js";
import {
  makeVersionBases,
  prepareFromBase,
  prepareVersion,
} from "./version-base.js";

/** Input for reading one part of one saved file. */
export interface ReadFileCommand {
  readonly artifactId: string;
  readonly maximumBytes: number;
  readonly offset: number;
  readonly path: string;
  readonly principal: Principal;
  readonly projectId: string | null;
  /** Null selects the current version. */
  readonly versionId: string | null;
}

/** One part of a saved file. The size and the fingerprint are of the file. */
export interface FilePart extends EncodedFilePart {
  readonly mediaType: string;
  readonly sha256: string;
  readonly size: number;
  readonly versionId: string;
}

/** Input for copying saved files to a new version of an artifact. */
export interface CopyFilesCommand {
  readonly files: readonly {
    readonly fromPath: string;
    readonly toPath: string;
  }[];
  readonly from: {
    readonly artifactId: string;
    readonly projectId: string | null;
    readonly versionId: string;
  };
  readonly idempotencyKey: string;
  readonly principal: Principal;
  readonly replace: boolean;
  readonly to: {
    readonly artifactId: string;
    readonly expectedCurrentVersionId: string;
    readonly projectId: string | null;
  };
}

/** Dependencies used to construct the file operations. */
export interface ArtifactFileDependencies {
  readonly blobs: {
    readonly readRange: (
      entry: ManifestEntry,
      range: BlobByteRange,
    ) => Effect.Effect<Uint8Array, BlobStorageFailure>;
  };
}

/** Expected failures produced by the file operations. */
export type ArtifactFileFailure =
  | FileAlreadyExists
  | FileNotFound
  | InvalidFileInput
  | ProjectManagementFailure
  | PublishArtifactFailure
  | VersionNotFound;

interface ArtifactFileOperations {
  readonly copyFiles: (
    command: CopyFilesCommand,
  ) => Effect.Effect<PublishedVersion, ArtifactFileFailure>;
  readonly readFile: (
    command: ReadFileCommand,
  ) => Effect.Effect<FilePart, ArtifactFileFailure>;
}

/** Reads and copies the stored files of saved versions. */
export class ArtifactFileService extends Context.Service<
  ArtifactFileService,
  ArtifactFileOperations
>()("artifact-server/application/ArtifactFileService") {
  /** Construct the file operations from the shared publication rules. */
  static readonly layer = (
    dependencies: ArtifactFileDependencies,
  ): Layer.Layer<
    ArtifactFileService,
    never,
    | ArtifactVisibilityService
    | AuthorizationService
    | ProjectManagementService
    | PublishArtifactService
  > =>
    Layer.effect(
      ArtifactFileService,
      Effect.gen(function*() {
        return makeArtifactFileService(
          dependencies,
          yield* AuthorizationService,
          yield* ProjectManagementService,
          yield* PublishArtifactService,
          yield* ArtifactVisibilityService,
        );
      }),
    );
}

function makeArtifactFileService(
  dependencies: ArtifactFileDependencies,
  authorization: AuthorizationOperations,
  projects: ProjectManagementService["Service"],
  publish: PublishArtifactService["Service"],
  visibility: ArtifactVisibilityService["Service"],
): ArtifactFileOperations {
  const bases = makeVersionBases(authorization, projects, visibility);

  const requireReadableVersion = Effect.fn(
    "ArtifactFileService.requireReadableVersion",
  )(function*(
    principal: Principal,
    selection: {
      readonly artifactId: string;
      readonly projectId: string | null;
      readonly versionId: string | null;
    },
  ): Effect.fn.Return<ArtifactVersion, ArtifactFileFailure> {
    const {artifactId, versionId} = selection;
    const project = yield* bases.resolveProject(principal, selection.projectId);
    const artifact = yield* visibility.requireArtifact(
      principal,
      project.id,
      artifactId,
    );
    yield* authorization.requireArtifactRead(principal);
    const saved = yield* visibility.findVersionOf(
      artifact,
      versionId ?? artifact.currentVersionId,
    );
    if (saved === null) {
      return yield* new VersionNotFound({
        message: "The saved version does not exist on this artifact.",
      });
    }
    return saved;
  });

  const readFile = Effect.fn("ArtifactFileService.readFile")(
    function*(
      command: ReadFileCommand,
    ): Effect.fn.Return<FilePart, ArtifactFileFailure> {
      const {maximumBytes} = command;
      const saved = yield* requireReadableVersion(command.principal, command);
      yield* requirePartSize(maximumBytes);
      const entry = yield* requireFile(saved, command.path, "path");
      const part = yield* readFilePart(
        entry,
        command,
        isTextMediaType(entry.mediaType),
        (range) => dependencies.blobs.readRange(entry, range),
      );
      return {
        ...part,
        mediaType: entry.mediaType,
        sha256: entry.sha256,
        size: entry.size,
        versionId: saved.version.id,
      };
    },
  );

  const copyFiles = Effect.fn("ArtifactFileService.copyFiles")(
    function*(
      command: CopyFilesCommand,
    ): Effect.fn.Return<PublishedVersion, ArtifactFileFailure> {
      const {files, principal, to} = command;
      const source = yield* requireReadableVersion(principal, command.from);
      const base = yield* bases.require({...to, principal});
      const {manifest} = base.saved;
      const prepared = yield* prepareFromBase(base, Effect.gen(function*() {
        if (files.length === 0 || files.length > maximumCopiedFiles) {
          return yield* new InvalidFileInput({
            message: `Name 1 to ${maximumCopiedFiles} files.`,
          });
        }
        const copied = yield* Effect.forEach(files, (file, index) =>
          requireFile(source, file.fromPath, `files[${index}].fromPath`).pipe(
            Effect.map((entry) => ({...entry, path: file.toPath})),
          )
        );
        const existing = new Set(manifest.entries.map(({path}) => path));
        const taken = copied.findIndex(({path}) => existing.has(path));
        if (taken !== -1 && !command.replace) {
          return yield* new FileAlreadyExists({
            message:
              `The target already has the path of files[${taken}].toPath. Send replace: true to replace the file.`,
          });
        }
        const replaced = new Set(copied.map(({path}) => path));
        return yield* prepareVersion({
          entryPath: manifest.entryPath,
          routingMode: manifest.routingMode,
          stored: [
            ...manifest.entries.filter(({path}) => !replaced.has(path)),
            ...copied,
          ],
          written: [],
        });
      }));
      return yield* publish.publishPreparedVersion({
        ...prepared,
        artifactId: to.artifactId,
        expectedCurrentVersionId: to.expectedCurrentVersionId,
        idempotencyKey: command.idempotencyKey,
        principal,
        projectId: base.projectId,
        source: {kind: "stored_files"},
      });
    },
  );

  return ArtifactFileService.of({copyFiles, readFile});
}

function requireFile(
  saved: ArtifactVersion,
  path: string,
  field: string,
): Effect.Effect<ManifestEntry, FileNotFound> {
  const entry = saved.manifest.entries.find((candidate) => candidate.path === path);
  return entry === undefined
    ? Effect.fail(new FileNotFound({
      message:
        `The version has no file with the path that ${field} names. The current manifest from artifact_get lists the files of the current version.`,
    }))
    : Effect.succeed(entry);
}
