import {createHash} from "node:crypto";

import {Context, DateTime, Effect, Layer, type Redacted} from "effect";

import type {ApplicationClock} from "./application-clock.js";
import {
  ArtifactCapabilityService,
  type CapabilityCommand,
  type CapabilityFailure,
} from "./artifact-capability.js";
import {ArtifactVisibilityService} from "./artifact-visibility.js";
import {AuthorizationService} from "./authorization.js";
import {retryAfterBlobRemoval} from "./blob-removal-guard.js";
import type {FileHost} from "./content-access.js";
import {
  type EncodedFilePart,
  type FilePartRequest,
  readFilePart,
  requirePartSize,
} from "./file-part.js";
import {ProjectManagementService} from "./project-management.js";
import type {StorageSpace} from "./storage-space.js";
import type {UploadGrantSecretProvider} from "./staged-upload.js";
import {
  dataRoles,
  type DocumentLimits,
  documentReach,
  sharedCollectionPermissions,
} from "../core/artifact-data.js";
import {
  type ArtifactRuntime,
  declaredCapabilities,
  runtimeReadLevels,
} from "../core/artifact-runtime.js";
import {
  ArtifactNotFound,
  type ArtifactRepositoryFailure,
  AuthenticationRequired,
  type BlobStorageFailure,
  DataAccessDenied,
  type DataQuotaExceeded,
  FileNotFound,
  FileRefused,
  FileTooLarge,
  InvalidCapabilityRequest,
  type InvalidFileInput,
  InvalidPagination,
  ProjectArchived,
  RuntimeNotDeclared,
  UploadedFileMismatch,
  UploadExpired,
} from "../core/errors.js";
import {isTextMediaType} from "../core/media-types.js";
import type {
  BlobByteRange,
  BlobWrite,
  IdGenerator,
  ReserveUploadedFile,
  StoredBlob,
  UploadedFileReservation,
} from "../core/ports.js";
import {svgProblem} from "../core/svg-safety.js";
import {uploadGrantDigestsEqual} from "../core/upload-grant.js";
import {
  isFileName,
  maximumFileNameLength,
  type StoredUploadedFile,
  svgMediaType,
  type UploadedFile,
  uploadedFileMediaType,
  type UploadedFilePosition,
} from "../core/uploaded-files.js";

/** How long the server waits for the bytes of a reserved file. */
const reservationLifetimeMilliseconds = 60 * 60 * 1_000;

/** The number of files that a list returns by default. */
export const defaultFilePageSize = 50;

/** The largest number of files that a list returns. */
export const maximumFilePageSize = 200;

/** Selects the artifact whose files the caller uses. */
export interface FileCommand extends CapabilityCommand {
  /** Apply the rules of a member also to a manager, who then tests the page. */
  readonly asRole?: "member";
}

/** Input for one upload with the session of the caller. */
export interface UploadFileCommand extends FileCommand {
  readonly body: ReadableStream<Uint8Array>;
  readonly mediaType: string;
  readonly name: string;
}

/** Input for the plan of one upload that a grant completes. */
export interface PlanFileUploadCommand extends CapabilityCommand {
  readonly mediaType: string;
  readonly name: string;
  readonly sha256: string;
  readonly size: number;
}

/** A reserved file with the grant that can send its bytes. */
export interface PlannedFileUpload {
  readonly expiresAt: string;
  readonly fileId: string;
  readonly grant: Redacted.Redacted;
}

/** Input for the bytes of one planned upload. */
export interface ReceiveFileCommand {
  readonly artifactId: string;
  readonly body: ReadableStream<Uint8Array>;
  readonly fileId: string;
  readonly grant: Redacted.Redacted;
}

/** Input for one page of a file list. */
export interface ListFilesCommand extends FileCommand {
  readonly cursor: string | null;
  readonly limit: number;
}

/** Input for one page of the files that a public link shares. */
export interface ListPublicFilesCommand extends
  Pick<ListFilesCommand, "artifactId" | "cursor" | "limit"> {}

/** Selects one uploaded file. */
export interface SelectFileCommand extends FileCommand {
  readonly fileId: string;
}

/** Input for one part of an uploaded file. */
export interface ReadUploadedFileCommand
  extends SelectFileCommand, FilePartRequest {}

/** Input for a copy of one file to the files of another artifact. */
export interface CopyUploadedFileCommand extends SelectFileCommand {
  readonly to: Pick<CapabilityCommand, "artifactId" | "projectId">;
}

/** One page of a file list, with the newest file first. */
export interface UploadedFilePage {
  readonly files: readonly UploadedFile[];
  readonly nextCursor: string | null;
}

/** One part of an uploaded file, with the record of the file. */
export interface UploadedFilePart extends EncodedFilePart {
  readonly file: UploadedFile;
}

/** Persistence and configuration required by uploaded files. */
export interface UploadedFileDependencies {
  readonly blobs: {
    readonly put: (write: BlobWrite) => Effect.Effect<StoredBlob, BlobStorageFailure>;
    readonly readRange: (
      file: Pick<UploadedFile, "sha256" | "size">,
      range: BlobByteRange,
    ) => Effect.Effect<Uint8Array, BlobStorageFailure>;
  };
  readonly clock: ApplicationClock;
  readonly ids: Pick<IdGenerator, "fileId" | "visitorId">;
  readonly limits: Pick<DocumentLimits, "fileBytes" | "files" | "filesBytes">;
  readonly repository: {
    readonly completeFile: (
      artifactId: string,
      fileId: string,
      completedAt: string,
    ) => Effect.Effect<StoredUploadedFile | null, ArtifactRepositoryFailure>;
    readonly deleteFile: (
      artifactId: string,
      fileId: string,
    ) => Effect.Effect<boolean, ArtifactRepositoryFailure>;
    readonly findFile: (
      artifactId: string,
      fileId: string,
    ) => Effect.Effect<StoredUploadedFile | null, ArtifactRepositoryFailure>;
    readonly findReservation: (
      artifactId: string,
      fileId: string,
    ) => Effect.Effect<UploadedFileReservation | null, ArtifactRepositoryFailure>;
    readonly findRuntime: (
      projectId: string,
      artifactId: string,
    ) => Effect.Effect<ArtifactRuntime, ArtifactRepositoryFailure>;
    readonly listFiles: (
      artifactId: string,
      after: UploadedFilePosition | null,
      limit: number,
    ) => Effect.Effect<readonly StoredUploadedFile[], ArtifactRepositoryFailure>;
    readonly reserveFile: (
      command: ReserveUploadedFile,
    ) => Effect.Effect<boolean, ArtifactRepositoryFailure | DataQuotaExceeded>;
  };
  readonly secrets: UploadGrantSecretProvider;
  readonly storage: Pick<StorageSpace, "requireReservedSpace">;
}

/** Expected failures of a read of uploaded files. */
export type UploadedFileReadFailure = CapabilityFailure | DataAccessDenied;

/** Expected failures of an upload. */
export type FileUploadFailure =
  | BlobStorageFailure
  | DataQuotaExceeded
  | FileRefused
  | FileTooLarge
  | InvalidCapabilityRequest
  | ProjectArchived
  | UploadedFileReadFailure
  | UploadExpired;

interface UploadedFileOperations {
  /** Copy one file to an artifact. The copy has a new ID and the same bytes. */
  readonly copyFile: (
    command: CopyUploadedFileCommand,
  ) => Effect.Effect<UploadedFile, FileNotFound | FileUploadFailure>;
  /** Delete one file. The deletion of an absent file succeeds. */
  readonly deleteFile: (
    command: SelectFileCommand,
  ) => Effect.Effect<
    {readonly existed: boolean},
    ProjectArchived | UploadedFileReadFailure
  >;
  /**
   * Find one file for a content host. Null hides the reason: no declaration, no
   * access, or no file.
   */
  readonly findHostedFile: (
    host: FileHost,
    fileId: string,
  ) => Effect.Effect<UploadedFile | null, ArtifactRepositoryFailure>;
  readonly listFiles: (
    command: ListFilesCommand,
  ) => Effect.Effect<UploadedFilePage, InvalidPagination | UploadedFileReadFailure>;
  /** List the files of a public artifact without an account. */
  readonly listPublicFiles: (
    command: ListPublicFilesCommand,
  ) => Effect.Effect<
    UploadedFilePage,
    | ArtifactNotFound
    | ArtifactRepositoryFailure
    | DataAccessDenied
    | InvalidPagination
    | RuntimeNotDeclared
  >;
  /** Reserve one file, and issue the grant that can send its bytes. */
  readonly planUpload: (
    command: PlanFileUploadCommand,
  ) => Effect.Effect<PlannedFileUpload, FileUploadFailure>;
  readonly readFile: (
    command: ReadUploadedFileCommand,
  ) => Effect.Effect<
    UploadedFilePart,
    BlobStorageFailure | FileNotFound | InvalidFileInput | UploadedFileReadFailure
  >;
  /** Store the bytes of a planned upload. */
  readonly receiveFile: (
    command: ReceiveFileCommand,
  ) => Effect.Effect<
    UploadedFile,
    | ArtifactRepositoryFailure
    | AuthenticationRequired
    | BlobStorageFailure
    | FileRefused
    | FileTooLarge
    | ProjectArchived
    | UploadedFileMismatch
    | UploadExpired
  >;
  readonly uploadFile: (
    command: UploadFileCommand,
  ) => Effect.Effect<UploadedFile, FileUploadFailure>;
}

/** Stores the files that pages and agents upload to an artifact. */
export class UploadedFileService extends Context.Service<
  UploadedFileService,
  UploadedFileOperations
>()("artifact-server/application/UploadedFileService") {
  static readonly layer = (
    dependencies: UploadedFileDependencies,
  ): Layer.Layer<
    UploadedFileService,
    never,
    | ArtifactCapabilityService
    | ArtifactVisibilityService
    | AuthorizationService
    | ProjectManagementService
  > =>
    Layer.effect(
      UploadedFileService,
      Effect.gen(function*() {
        const authorization = yield* AuthorizationService;
        const {requireCapability} = yield* ArtifactCapabilityService;
        const projects = yield* ProjectManagementService;
        const visibility = yield* ArtifactVisibilityService;
        const {blobs, clock, ids, limits, repository, secrets, storage} = dependencies;

        const admit = Effect.fnUntraced(function*(command: FileCommand) {
          const {artifact, declarationHash, manager, settings} =
            yield* requireCapability(command, "files");
          return {
            artifact,
            declarationHash,
            permissions: sharedCollectionPermissions(
              settings,
              command.asRole ?? (manager ? dataRoles.manager : dataRoles.member),
            ),
          };
        });

        const admitRead = Effect.fnUntraced(function*(command: FileCommand) {
          const {artifact, permissions} = yield* admit(command);
          if (!permissions.read) return yield* accessDenied();
          return artifact;
        });

        const admitChange = Effect.fnUntraced(function*(command: FileCommand) {
          const admitted = yield* admit(command);
          const {principal} = command;
          yield* authorization.requireDocumentWrite(principal);
          const project = yield* projects.getProject({
            principal,
            projectId: admitted.artifact.projectId,
          });
          if (project.archivedAt !== null) return yield* projectArchived();
          if (admitted.permissions.write === documentReach.none) {
            return yield* accessDenied();
          }
          return admitted;
        });

        /** Reserve the record and the quota of one file. */
        const reserve = Effect.fnUntraced(function*(
          {artifact, declarationHash}: Effect.Success<ReturnType<typeof admitChange>>,
          {principal}: CapabilityCommand,
          file: Pick<ReserveUploadedFile, "mediaType" | "name" | "sha256" | "size">,
          grantDigest: string | null,
        ) {
          if (!isFileName(file.name)) {
            return yield* new InvalidCapabilityRequest({
              message:
                `A file name needs 1 to ${maximumFileNameLength} characters, without a path separator or a control character.`,
            });
          }
          if (file.size > limits.fileBytes) return yield* fileTooLarge(limits.fileBytes);
          const now = yield* clock.now;
          const expiresAt = DateTime.formatIso(
            DateTime.addDuration(now, reservationLifetimeMilliseconds),
          );
          const fileId = ids.fileId();
          const reserved = yield* repository.reserveFile({
            artifactId: artifact.id,
            createdAt: DateTime.formatIso(now),
            declarationHash,
            expiresAt,
            fileId,
            grantDigest,
            limits,
            mediaType: uploadedFileMediaType(file.mediaType, file.name),
            name: file.name,
            principalId: principal.id,
            projectId: artifact.projectId,
            sha256: file.sha256,
            size: file.size,
            visitorId: ids.visitorId(),
          });
          if (!reserved) {
            return yield* new RuntimeNotDeclared({
              message: "The declaration of the artifact changed during the upload. Try again.",
            });
          }
          yield* storage.requireReservedSpace().pipe(
            Effect.onError(() =>
              repository.deleteFile(artifact.id, fileId).pipe(Effect.ignore)
            ),
          );
          return {artifactId: artifact.id, expiresAt, fileId};
        });

        const complete = Effect.fnUntraced(function*(
          artifactId: string,
          fileId: string,
        ) {
          const completed = yield* repository.completeFile(
            artifactId,
            fileId,
            DateTime.formatIso(yield* clock.now),
          );
          return completed === null ? yield* uploadExpired() : completed.file;
        });

        /** Store the bytes, or remove the reservation after a failure. */
        const store = (
          artifactId: string,
          fileId: string,
          {bytes, sha256}: FileBytes,
        ) =>
          retryAfterBlobRemoval(
            Effect.suspend(() => blobs.put({
              body: new Blob([bytes]).stream(),
              sha256,
              size: bytes.byteLength,
            })).pipe(Effect.andThen(complete(artifactId, fileId))),
          ).pipe(
            Effect.onError(() =>
              repository.deleteFile(artifactId, fileId).pipe(Effect.ignore)
            ),
          );

        const uploadFile = Effect.fn("UploadedFileService.uploadFile")(
          function*(command: UploadFileCommand) {
            const admitted = yield* admitChange(command);
            const file = yield* readBytes(command.body, limits.fileBytes);
            const mediaType = uploadedFileMediaType(command.mediaType, command.name);
            yield* requireSafeContent(mediaType, file.bytes);
            const {artifactId, fileId} = yield* reserve(admitted, command, {
              mediaType,
              name: command.name,
              sha256: file.sha256,
              size: file.bytes.byteLength,
            }, null);
            return yield* store(artifactId, fileId, file);
          },
        );

        const planUpload = Effect.fn("UploadedFileService.planUpload")(
          function*(command: PlanFileUploadCommand) {
            const admitted = yield* admitChange(command);
            const {digest, token} = secrets.issue();
            const {expiresAt, fileId} = yield* reserve(admitted, command, command, digest);
            return {expiresAt, fileId, grant: token};
          },
        );

        const receiveFile = Effect.fn("UploadedFileService.receiveFile")(
          function*({artifactId, body, fileId, grant}: ReceiveFileCommand) {
            const reservation = yield* repository.findReservation(artifactId, fileId);
            if (
              reservation === null || reservation.grantDigest === null ||
              !uploadGrantDigestsEqual(secrets.digest(grant), reservation.grantDigest)
            ) {
              return yield* new AuthenticationRequired({
                message: "A valid upload grant is required.",
              });
            }
            if (reservation.projectArchivedAt !== null) return yield* projectArchived();
            if (reservation.expiresAt <= DateTime.formatIso(yield* clock.now)) {
              return yield* uploadExpired();
            }
            const file = yield* readBytes(body, limits.fileBytes);
            if (
              file.bytes.byteLength !== reservation.size ||
              file.sha256 !== reservation.sha256
            ) {
              // The caller can send the correct bytes with the same grant.
              return yield* new UploadedFileMismatch({
                message: "The bytes do not match the size and the fingerprint of the plan.",
              });
            }
            yield* requireSafeContent(reservation.mediaType, file.bytes).pipe(
              Effect.tapError(() => repository.deleteFile(artifactId, fileId)),
            );
            return yield* store(artifactId, fileId, file);
          },
        );

        const readPage = Effect.fnUntraced(
          function*<Failure>(
            {cursor, limit}: Pick<ListFilesCommand, "cursor" | "limit">,
            findArtifact: Effect.Effect<string, Failure>,
          ) {
            const after = yield* parseCursor(cursor);
            if (!Number.isSafeInteger(limit) || limit < 1 || limit > maximumFilePageSize) {
              return yield* new InvalidPagination({
                message: `The limit must be 1 to ${maximumFilePageSize}.`,
              });
            }
            // One extra file shows whether files remain after the page.
            const stored = yield* repository.listFiles(
              yield* findArtifact,
              after,
              limit + 1,
            );
            const files = stored.slice(0, limit).map(({file}) => file);
            const last = files.at(-1);
            const page: UploadedFilePage = {
              files,
              nextCursor: stored.length > limit && last !== undefined
                ? `${last.createdAt}/${last.id}`
                : null,
            };
            return page;
          },
        );

        const listFiles = Effect.fn("UploadedFileService.listFiles")(
          (command: ListFilesCommand) =>
            readPage(command, Effect.map(admitRead(command), ({id}) => id)),
        );

        // The public link and the declaration are read again for each request,
        // so a change of one of them applies at once.
        const listPublicFiles = Effect.fn("UploadedFileService.listPublicFiles")(
          (command: ListPublicFilesCommand) =>
            readPage(command, Effect.gen(function*() {
              const {artifact} = yield* visibility
                .requirePublicArtifact(command.artifactId).pipe(
                  // Without an account, an artifact that is not public does not exist.
                  Effect.catchTag("ContentSessionRequired", () =>
                    Effect.fail(new ArtifactNotFound({
                      message: "The artifact does not exist.",
                    }))),
                );
              const {declaration} = yield* repository.findRuntime(
                artifact.projectId,
                artifact.id,
              );
              const files = declaredCapabilities(declaration).files;
              if (files === undefined) {
                return yield* new RuntimeNotDeclared({
                  message: "The declaration of the artifact does not name the capability files.",
                });
              }
              if (files.read !== runtimeReadLevels.public) return yield* accessDenied();
              return artifact.id;
            })),
        );

        const requireFile = Effect.fnUntraced(function*(command: SelectFileCommand) {
          const artifact = yield* admitRead(command);
          const stored = yield* repository.findFile(artifact.id, command.fileId);
          if (stored === null) {
            return yield* new FileNotFound({
              message: "The artifact has no uploaded file with this ID.",
            });
          }
          return stored.file;
        });

        const readFile = Effect.fn("UploadedFileService.readFile")(
          function*(command: ReadUploadedFileCommand) {
            yield* requirePartSize(command.maximumBytes);
            const file = yield* requireFile(command);
            const part = yield* readFilePart(
              file,
              command,
              // A file from before this rule can have an unreliable type.
              isTextMediaType(uploadedFileMediaType(file.mediaType, file.name)),
              (range) => blobs.readRange(file, range),
            );
            return {...part, file};
          },
        );

        const copyFile = Effect.fn("UploadedFileService.copyFile")(
          function*(command: CopyUploadedFileCommand) {
            const source = yield* requireFile(command);
            const target = {...command.to, principal: command.principal};
            const {artifactId, fileId} = yield* reserve(
              yield* admitChange(target),
              target,
              source,
              null,
            );
            // The bytes are already in the installation.
            return yield* complete(artifactId, fileId);
          },
        );

        const deleteFile = Effect.fn("UploadedFileService.deleteFile")(
          function*(command: SelectFileCommand) {
            const {artifact, permissions} = yield* admitChange(command);
            const stored = yield* repository.findFile(artifact.id, command.fileId);
            if (stored === null) return {existed: false};
            if (
              permissions.delete !== documentReach.any &&
              stored.authorPrincipalId !== command.principal.id
            ) {
              return yield* accessDenied();
            }
            return {existed: yield* repository.deleteFile(artifact.id, command.fileId)};
          },
        );

        const findHostedFile = Effect.fn("UploadedFileService.findHostedFile")(
          function*(host: FileHost, fileId: string) {
            const {declaration} = yield* repository.findRuntime(
              host.projectId,
              host.artifactId,
            );
            const level = declaredCapabilities(declaration).files?.read;
            if (level === undefined) return null;
            const {holderPrincipalId} = host;
            const mayRead = holderPrincipalId === null
              ? level === runtimeReadLevels.public
              : level !== runtimeReadLevels.manager ||
                (yield* visibility.isManagingHolder(holderPrincipalId, host));
            if (!mayRead) return null;
            return (yield* repository.findFile(host.artifactId, fileId))?.file ?? null;
          },
        );

        return UploadedFileService.of({
          copyFile,
          deleteFile,
          findHostedFile,
          listFiles,
          listPublicFiles,
          planUpload,
          readFile,
          receiveFile,
          uploadFile,
        });
      }),
    );
}

/** The complete content of one file, which the server checks before it stores it. */
interface FileBytes {
  readonly bytes: Uint8Array<ArrayBuffer>;
  readonly sha256: string;
}

/** Read a body into memory, and stop at the first byte above the limit. */
const readBytes = Effect.fnUntraced(function*(
  body: ReadableStream<Uint8Array>,
  maximumBytes: number,
): Effect.fn.Return<FileBytes, FileTooLarge> {
  const chunks: Uint8Array[] = [];
  let size = 0;
  const complete = yield* Effect.promise(async () => {
    for await (const chunk of body) {
      size += chunk.byteLength;
      if (size > maximumBytes) return false;
      chunks.push(chunk);
    }
    return true;
  });
  if (!complete) return yield* fileTooLarge(maximumBytes);
  const bytes = new Uint8Array(size);
  const fingerprint = createHash("sha256");
  let position = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, position);
    fingerprint.update(chunk);
    position += chunk.byteLength;
  }
  return {bytes, sha256: fingerprint.digest("hex")};
});

/** Refuse an image that can run code or load something from another place. */
function requireSafeContent(
  mediaType: string,
  bytes: Uint8Array,
): Effect.Effect<void, FileRefused> {
  const problem = mediaType === svgMediaType ? svgProblem(bytes) : null;
  return problem === null
    ? Effect.void
    : Effect.fail(new FileRefused({
      message: `The server does not store this SVG file, because ${problem}.`,
    }));
}

function parseCursor(
  cursor: string | null,
): Effect.Effect<UploadedFilePosition | null, InvalidPagination> {
  if (cursor === null) return Effect.succeed(null);
  const [createdAt = "", id = ""] = /^([0-9TZ:.-]{20,30})\/([A-Za-z0-9_-]{1,100})$/u
    .exec(cursor)?.slice(1) ?? [];
  return id === ""
    ? Effect.fail(new InvalidPagination({
      message: "The cursor is not valid. Send the nextCursor of an earlier list.",
    }))
    : Effect.succeed({createdAt, id});
}

function accessDenied(): Effect.Effect<never, DataAccessDenied> {
  return Effect.fail(new DataAccessDenied({
    message: "The declaration does not allow this use of the files.",
  }));
}

function fileTooLarge(maximumBytes: number): Effect.Effect<never, FileTooLarge> {
  return Effect.fail(new FileTooLarge({
    message: `An uploaded file can use at most ${maximumBytes} bytes.`,
  }));
}

function projectArchived(): Effect.Effect<never, ProjectArchived> {
  return Effect.fail(new ProjectArchived({
    message: "The project is archived and cannot accept new work.",
  }));
}

function uploadExpired(): Effect.Effect<never, UploadExpired> {
  return Effect.fail(new UploadExpired({
    message: "The upload has expired. Plan it again.",
  }));
}
