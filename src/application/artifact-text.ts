import {createHash} from "node:crypto";

import {Context, Effect, Layer, type Schema} from "effect";

import {
  type BlobStorageFailure,
  FileNotEditable,
  FileNotFound,
  InvalidFileInput,
  type InvalidRuntimeDeclaration,
  type TextNotFound,
  type TextNotUnique,
} from "../core/errors.js";
import type {Principal} from "../core/identity.js";
import {
  isTextMediaType,
  knownMediaTypeForPath,
} from "../core/media-types.js";
import {
  accessSettings,
  type CanonicalManifest,
  type ManifestEntry,
  type PublishedVersion,
  type ReviewMode,
  type RoutingMode,
} from "../core/model.js";
import {
  maximumEditableFileBytes,
  maximumTextEdits,
  maximumTextPublicationBytes,
  maximumTextPublicationFiles,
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
import {parseInitialRuntime} from "./runtime-declaration.js";
import {
  makeVersionBases,
  prepareFromBase,
  prepareVersion,
  type WrittenFile,
} from "./version-base.js";
import {byteStream} from "./byte-stream.js";
import {applyTextEdits, decodeUtf8, type TextEdit} from "./text-edits.js";

const defaultTextMediaType = "text/plain; charset=utf-8";
const defaultEntryPath = "index.html";
const charsetPattern = /;\s*charset\s*=\s*"?([^\s;"]+)/iu;

/** One text file that a caller sends in full. */
export interface TextFileInput {
  /** Null selects the media type of the file extension, or plain text. */
  readonly mediaType: string | null;
  readonly path: string;
  readonly text: string;
}

/** Where a text publication goes. */
export type TextPublicationTarget =
  | {
    readonly kind: "new_artifact";
    readonly name: string;
    readonly reviewMode: ReviewMode;
    /** The unvalidated declaration that the artifact starts with, or null. */
    readonly runtime: Schema.Json;
    readonly tags: readonly string[];
  }
  | {
    readonly artifactId: string;
    readonly expectedCurrentVersionId: string;
    readonly keepOtherFiles: boolean;
    readonly kind: "new_version";
    readonly remove: readonly string[];
  };

/** Input for publishing text files without an upload plan. */
export interface PublishTextCommand {
  /** Null keeps the entry file, or selects index.html or the only file. */
  readonly entryPath: string | null;
  readonly files: readonly TextFileInput[];
  /** A name of the icon list or an SVG. Null keeps the present icon. */
  readonly icon?: string | null;
  readonly idempotencyKey: string;
  readonly principal: Principal;
  readonly projectId: string | null;
  /** Null keeps the routing mode, or selects static for a new artifact. */
  readonly routingMode: RoutingMode | null;
  /** Whether an agent or a page of the artifact sent the files. */
  readonly source: "agent" | "page";
  readonly target: TextPublicationTarget;
}

/** Input for changing passages of one text file of the current version. */
export interface EditTextCommand {
  readonly artifactId: string;
  readonly edits: readonly TextEdit[];
  readonly expectedCurrentVersionId: string;
  readonly idempotencyKey: string;
  readonly path: string;
  readonly principal: Principal;
  readonly projectId: string | null;
}

/** Stored bytes that an edit reads. */
export interface EditableFileStorage {
  readonly readBytes: (
    entry: ManifestEntry,
  ) => Effect.Effect<Uint8Array, BlobStorageFailure>;
}

/** Dependencies used to construct the text operations. */
export interface ArtifactTextDependencies {
  readonly blobs: EditableFileStorage;
}

/** Expected failures produced by the text operations. */
export type ArtifactTextFailure =
  | FileNotEditable
  | FileNotFound
  | InvalidFileInput
  | InvalidRuntimeDeclaration
  | ProjectManagementFailure
  | PublishArtifactFailure
  | TextNotFound
  | TextNotUnique;

interface ArtifactTextOperations {
  readonly editText: (
    command: EditTextCommand,
  ) => Effect.Effect<PublishedVersion, ArtifactTextFailure>;
  readonly publishText: (
    command: PublishTextCommand,
  ) => Effect.Effect<PublishedVersion, ArtifactTextFailure>;
}

/** Publishes and edits bounded text through the ordinary publication service. */
export class ArtifactTextService extends Context.Service<
  ArtifactTextService,
  ArtifactTextOperations
>()("artifact-server/application/ArtifactTextService") {
  /** Construct the text operations from the shared publication rules. */
  static readonly layer = (
    dependencies: ArtifactTextDependencies,
  ): Layer.Layer<
    ArtifactTextService,
    never,
    | ArtifactVisibilityService
    | AuthorizationService
    | ProjectManagementService
    | PublishArtifactService
  > =>
    Layer.effect(
      ArtifactTextService,
      Effect.gen(function*() {
        return makeArtifactTextService(
          dependencies,
          yield* AuthorizationService,
          yield* ProjectManagementService,
          yield* PublishArtifactService,
          yield* ArtifactVisibilityService,
        );
      }),
    );
}

function makeArtifactTextService(
  dependencies: ArtifactTextDependencies,
  authorization: AuthorizationOperations,
  projects: ProjectManagementService["Service"],
  publish: PublishArtifactService["Service"],
  visibility: ArtifactVisibilityService["Service"],
): ArtifactTextOperations {
  const bases = makeVersionBases(authorization, projects, visibility);

  const publishText = Effect.fn("ArtifactTextService.publishText")(
    function*(
      command: PublishTextCommand,
    ): Effect.fn.Return<PublishedVersion, ArtifactTextFailure> {
      const {target} = command;
      const common = {
        icon: command.icon ?? null,
        idempotencyKey: command.idempotencyKey,
        principal: command.principal,
        source: {kind: command.source === "page" ? "page" : "stored_files"},
      } as const;
      if (target.kind === "new_artifact") {
        yield* authorization.requireArtifactCreation(command.principal);
        const project = yield* bases.resolveProject(command.principal, command.projectId);
        const texts = yield* parseTextFiles(command.files);
        const prepared = yield* prepareVersion({
          entryPath: command.entryPath ?? defaultEntryFor(texts),
          stored: [],
          routingMode: command.routingMode ?? "static",
          written: texts,
        });
        return yield* publish.publishPreparedNew({
          ...common,
          ...prepared,
          accessSetting: accessSettings.accountRequired,
          name: target.name,
          projectId: project.id,
          reviewMode: target.reviewMode,
          runtime: yield* parseInitialRuntime(
            authorization,
            command.principal,
            target.runtime,
          ),
          tags: target.tags,
        });
      }
      const base = yield* bases.require({...command, ...target});
      const {manifest} = base.saved;
      const prepared = yield* prepareFromBase(base, Effect.gen(function*() {
        const texts = yield* parseTextFiles(command.files);
        yield* requireRemovablePaths(manifest, texts, target.remove);
        const replaced = new Set([
          ...target.remove,
          ...texts.map(({entry}) => entry.path),
        ]);
        const kept = target.keepOtherFiles
          ? manifest.entries.filter((entry) => !replaced.has(entry.path))
          : [];
        const paths = new Set(
          [...kept, ...texts.map(({entry}) => entry)].map(({path}) => path),
        );
        return yield* prepareVersion({
          entryPath: command.entryPath ??
            (paths.has(manifest.entryPath)
              ? manifest.entryPath
              : defaultEntryFor(texts)),
          stored: kept,
          routingMode: command.routingMode ?? manifest.routingMode,
          written: texts,
        });
      }));
      return yield* publish.publishPreparedVersion({
        ...common,
        ...prepared,
        artifactId: target.artifactId,
        expectedCurrentVersionId: target.expectedCurrentVersionId,
        projectId: base.projectId,
      });
    },
  );

  const editText = Effect.fn("ArtifactTextService.editText")(
    function*(
      command: EditTextCommand,
    ): Effect.fn.Return<PublishedVersion, ArtifactTextFailure> {
      const base = yield* bases.require(command);
      // A failed edit tells the caller what the file contains.
      yield* authorization.requireArtifactRead(command.principal);
      const {manifest} = base.saved;
      const prepared = yield* prepareFromBase(base, Effect.gen(function*() {
        yield* requireEditBounds(command.edits);
        const entry = manifest.entries.find(({path}) => path === command.path);
        if (entry === undefined) {
          return yield* new FileNotFound({
            message: "The version has no file with this path. artifact_get lists the files of the current version.",
          });
        }
        const before = yield* readEditableText(entry);
        const after = yield* applyTextEdits(before, command.edits);
        const file = textFile(entry.path, entry.mediaType, after);
        if (file.entry.size > maximumEditableFileBytes) {
          return yield* new FileNotEditable({
            message:
              `The file would have more than ${maximumEditableFileBytes} bytes after the edit.`,
          });
        }
        return yield* prepareVersion({
          entryPath: manifest.entryPath,
          stored: manifest.entries.filter(({path}) => path !== entry.path),
          routingMode: manifest.routingMode,
          written: [file],
        });
      }));
      return yield* publish.publishPreparedVersion({
        ...prepared,
        artifactId: command.artifactId,
        expectedCurrentVersionId: command.expectedCurrentVersionId,
        idempotencyKey: command.idempotencyKey,
        principal: command.principal,
        projectId: base.projectId,
        source: {kind: "stored_files"},
      });
    },
  );

  const readEditableText = Effect.fn("ArtifactTextService.readEditableText")(
    function*(
      entry: ManifestEntry,
    ): Effect.fn.Return<string, FileNotEditable | BlobStorageFailure> {
      if (!isTextMediaType(entry.mediaType)) {
        return yield* new FileNotEditable({
          message: "The file has no text media type.",
        });
      }
      if (entry.size > maximumEditableFileBytes) {
        return yield* new FileNotEditable({
          message: `The file has more than ${maximumEditableFileBytes} bytes.`,
        });
      }
      const text = decodeUtf8(yield* dependencies.blobs.readBytes(entry));
      if (text === null) {
        return yield* new FileNotEditable({
          message: "The file is not valid UTF-8.",
        });
      }
      return text;
    },
  );

  return ArtifactTextService.of({editText, publishText});
}

function textFile(
  path: string,
  mediaType: string,
  text: string,
): WrittenFile {
  const bytes = new TextEncoder().encode(text);
  const file = {
    path,
    sha256: createHash("sha256").update(bytes).digest("hex"),
    size: bytes.byteLength,
  };
  return {
    entry: {...file, mediaType},
    source: {
      ...file,
      open: () => Effect.sync(() => byteStream(bytes)),
    },
  };
}

/** Check text files and prepare their bytes. */
export const parseTextFiles = Effect.fnUntraced(function*(
  files: readonly TextFileInput[],
): Effect.fn.Return<readonly WrittenFile[], InvalidFileInput> {
  if (files.length === 0 || files.length > maximumTextPublicationFiles) {
    return yield* new InvalidFileInput({
      message:
        `Send 1 to ${maximumTextPublicationFiles} text files. Use artifact_create_upload for more files.`,
    });
  }
  const parsed = yield* Effect.forEach(files, parseTextFile);
  const total = parsed.reduce((sum, {entry}) => sum + entry.size, 0);
  if (total > maximumTextPublicationBytes) {
    return yield* new InvalidFileInput({
      message:
        `The text of all files together has ${total} bytes, and the maximum is ${maximumTextPublicationBytes}. Use artifact_create_upload.`,
    });
  }
  return parsed;
});

const parseTextFile = Effect.fnUntraced(function*(
  file: TextFileInput,
  index: number,
): Effect.fn.Return<WrittenFile, InvalidFileInput> {
  const mediaType = file.mediaType ?? knownMediaTypeForPath(file.path) ??
    defaultTextMediaType;
  if (!isTextMediaType(mediaType)) {
    return yield* new InvalidFileInput({
      message:
        `files[${index}] has no text media type. Use artifact_create_upload for a binary file.`,
    });
  }
  const charset = charsetPattern.exec(mediaType)?.[1]?.toLowerCase();
  if (charset !== undefined && charset !== "utf-8" && charset !== "utf8") {
    return yield* new InvalidFileInput({
      message: `files[${index}] must have the charset utf-8, because the server stores UTF-8.`,
    });
  }
  if (!file.text.isWellFormed()) {
    return yield* new InvalidFileInput({
      message: `The text of files[${index}] contains an unpaired surrogate.`,
    });
  }
  return textFile(file.path, mediaType, file.text);
});

const requireRemovablePaths = Effect.fnUntraced(function*(
  manifest: CanonicalManifest,
  texts: readonly WrittenFile[],
  remove: readonly string[],
): Effect.fn.Return<void, InvalidFileInput> {
  if (remove.length > maximumTextPublicationFiles) {
    return yield* new InvalidFileInput({
      message: `One call can remove at most ${maximumTextPublicationFiles} files.`,
    });
  }
  const saved = new Set(manifest.entries.map(({path}) => path));
  const published = new Set(texts.map(({entry}) => entry.path));
  const wrong = remove.findIndex((path) => !saved.has(path) || published.has(path));
  if (wrong !== -1) {
    return yield* new InvalidFileInput({
      message:
        `remove[${wrong}] must name a file of the current version that the call does not publish.`,
    });
  }
  return undefined;
});

const requireEditBounds = Effect.fnUntraced(function*(
  edits: readonly TextEdit[],
): Effect.fn.Return<void, InvalidFileInput> {
  if (edits.length === 0 || edits.length > maximumTextEdits) {
    return yield* new InvalidFileInput({
      message: `Send 1 to ${maximumTextEdits} edits.`,
    });
  }
  const total = edits.reduce(
    (sum, {newText, oldText}) =>
      sum + Buffer.byteLength(oldText) + Buffer.byteLength(newText),
    0,
  );
  if (total > maximumTextPublicationBytes) {
    return yield* new InvalidFileInput({
      message:
        `All edits together have more than ${maximumTextPublicationBytes} bytes. Use artifact_create_upload.`,
    });
  }
  return undefined;
});

/** The only file, or index.html. The manifest refuses it when it is absent. */
function defaultEntryFor(texts: readonly WrittenFile[]): string {
  const [first, ...others] = texts;
  return first !== undefined && others.length === 0
    ? first.entry.path
    : defaultEntryPath;
}
