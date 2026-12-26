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
import {
  maximumCopiedFiles,
  maximumFilePartBytes,
} from "../core/publishing-limits.js";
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
import {decodeUtf8} from "./text-edits.js";
import {
  makeVersionBases,
  prepareFromBase,
  prepareVersion,
} from "./version-base.js";

/** The most bytes of one UTF-8 character after its first byte. */
const maximumContinuationBytes = 3;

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
export interface FilePart {
  readonly content: string;
  readonly encoding: "base64" | "utf8";
  readonly mediaType: string;
  /** The offset of the next part, or null at the end of the file. */
  readonly nextOffset: number | null;
  readonly offset: number;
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
      const {maximumBytes, offset} = command;
      const saved = yield* requireReadableVersion(command.principal, command);
      if (
        !Number.isSafeInteger(maximumBytes) ||
        maximumBytes < 1 ||
        maximumBytes > maximumFilePartBytes
      ) {
        return yield* new InvalidFileInput({
          message: `maximumBytes must be 1 to ${maximumFilePartBytes}.`,
        });
      }
      const entry = yield* requireFile(saved, command.path, "path");
      if (!Number.isSafeInteger(offset) || offset < 0 || offset > entry.size) {
        return yield* new InvalidFileInput({
          message: `offset must be 0 to ${entry.size}, which is the size of the file.`,
        });
      }
      const end = Math.min(entry.size, offset + maximumBytes + maximumContinuationBytes);
      const bytes = end === offset
        ? new Uint8Array()
        : yield* dependencies.blobs.readRange(entry, {
          endInclusive: end - 1,
          start: offset,
        });
      const part = filePart(
        bytes,
        maximumBytes,
        isTextMediaType(entry.mediaType),
      );
      const next = offset + part.byteLength;
      return {
        content: part.content,
        encoding: part.encoding,
        mediaType: entry.mediaType,
        nextOffset: next === entry.size ? null : next,
        offset,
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

/** The content of one part and the number of file bytes that it covers. */
interface EncodedPart {
  readonly byteLength: number;
  readonly content: string;
  readonly encoding: FilePart["encoding"];
}

/**
 * Encode one part. `bytes` can have a few bytes more than the maximum, so that
 * a part of a text file ends between two characters. A part always has at
 * least one character, also if that character is longer than the maximum.
 */
function filePart(
  bytes: Uint8Array,
  maximumBytes: number,
  isText: boolean,
): EncodedPart {
  if (isText) {
    const part = bytes.subarray(0, characterBoundary(bytes, maximumBytes));
    const content = decodeUtf8(part);
    if (content !== null) {
      return {byteLength: part.byteLength, content, encoding: "utf8"};
    }
  }
  const part = bytes.subarray(0, maximumBytes);
  return {
    byteLength: part.byteLength,
    content: Buffer.from(part).toString("base64"),
    encoding: "base64",
  };
}

function characterBoundary(bytes: Uint8Array, maximum: number): number {
  if (bytes.byteLength <= maximum) return bytes.byteLength;
  let end = maximum;
  while (end > 0 && isContinuationByte(bytes[end])) end -= 1;
  if (end > 0) return end;
  end = maximum;
  while (end < bytes.byteLength && isContinuationByte(bytes[end])) end += 1;
  return end;
}

function isContinuationByte(byte: number | undefined): boolean {
  return byte !== undefined && (byte & 0b1100_0000) === 0b1000_0000;
}
