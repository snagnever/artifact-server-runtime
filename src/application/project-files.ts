import {Context, Effect, Layer} from "effect";

import {
  ArtifactCapabilityService,
  type CapabilityCommand,
  type CapabilityFailure,
} from "./artifact-capability.js";
import {ArtifactVisibilityService} from "./artifact-visibility.js";
import {readFilePart} from "./file-part.js";
import {
  type ArtifactRepositoryFailure,
  type BlobStorageFailure,
  FileNotFound,
  type InvalidFileInput,
  RuntimeNotDeclared,
} from "../core/errors.js";
import type {Principal} from "../core/identity.js";
import type {ManifestEntry} from "../core/model.js";
import type {BlobByteRange} from "../core/ports.js";
import {maximumProjectFilePartBytes} from "../core/publishing-limits.js";

/** How many declared artifacts one request looks up at the same time. */
const lookupConcurrency = 5;

/** Selects the declared artifact whose current files a page reads. */
export interface ListProjectFilesCommand extends CapabilityCommand {
  readonly sourceArtifactId: string;
}

/** Selects one part of one file. */
export interface ReadProjectFileCommand extends ListProjectFilesCommand {
  readonly offset: number;
  readonly path: string;
}

/** The files of the current version of a declared artifact. */
export interface ProjectFileList {
  readonly files: readonly ManifestEntry[];
  readonly name: string;
  readonly number: number;
  readonly versionId: string;
}

/** One part of a file. The size and the fingerprint are of the complete file. */
export interface ProjectFilePart {
  readonly base64: string;
  readonly mediaType: string;
  readonly nextOffset: number | null;
  readonly offset: number;
  readonly sha256: string;
  readonly size: number;
  readonly versionId: string;
}

/** The declared artifacts as one person can know them. */
export interface DeclaredProjectFiles {
  readonly artifacts: readonly {
    readonly artifactId: string;
    readonly name: string;
  }[];
  /** How many declared artifacts are missing or hidden from the person. */
  readonly otherCount: number;
}

/** Dependencies used to construct the reads of project files. */
export interface ProjectFileDependencies {
  readonly readRange: (
    entry: ManifestEntry,
    range: BlobByteRange,
  ) => Effect.Effect<Uint8Array, BlobStorageFailure>;
}

/** Expected failures of a read of project files. */
export type ProjectFileFailure =
  | BlobStorageFailure
  | CapabilityFailure
  | FileNotFound
  | InvalidFileInput;

interface ProjectFileOperations {
  readonly list: (
    command: ListProjectFilesCommand,
  ) => Effect.Effect<ProjectFileList, ProjectFileFailure>;
  readonly read: (
    command: ReadProjectFileCommand,
  ) => Effect.Effect<ProjectFilePart, ProjectFileFailure>;
}

/** Reads the files of declared artifacts with the access of the caller. */
export class ProjectFileService extends Context.Service<
  ProjectFileService,
  ProjectFileOperations
>()("artifact-server/application/ProjectFileService") {
  /** Construct the service from the capability check and the visibility gate. */
  static readonly layer = (
    {readRange}: ProjectFileDependencies,
  ): Layer.Layer<
    ProjectFileService,
    never,
    ArtifactCapabilityService | ArtifactVisibilityService
  > =>
    Layer.effect(
      ProjectFileService,
      Effect.gen(function*() {
        const capabilities = yield* ArtifactCapabilityService;
        const visibility = yield* ArtifactVisibilityService;

        const requireSource = Effect.fn("ProjectFileService.requireSource")(
          function*(command: ListProjectFilesCommand) {
            const {principal, sourceArtifactId} = command;
            const {artifact, settings} = yield* capabilities.requireCapability(
              command,
              "projectFiles",
            );
            if (!settings.artifacts.includes(sourceArtifactId)) {
              return yield* new RuntimeNotDeclared({
                message:
                  "The runtime declaration of the artifact does not name the other artifact in projectFiles.",
              });
            }
            // A hidden artifact, an unknown one, and one of another project
            // must not differ.
            const missing = Effect.fail(new FileNotFound({
              message: "The project has no such artifact for this person.",
            }));
            const source = yield* visibility.requireArtifact(
              principal,
              artifact.projectId,
              sourceArtifactId,
            ).pipe(Effect.catchTag("ArtifactNotFound", () => missing));
            const saved = yield* visibility.findVersionOf(
              source,
              source.currentVersionId,
            );
            return saved === null
              ? yield* missing
              : {...saved, name: source.name};
          },
        );

        const list = Effect.fn("ProjectFileService.list")(
          function*(command: ListProjectFilesCommand) {
            const {manifest, name, version} = yield* requireSource(command);
            return {
              files: manifest.entries,
              name,
              number: version.number,
              versionId: version.id,
            };
          },
        );

        const read = Effect.fn("ProjectFileService.read")(
          function*(command: ReadProjectFileCommand) {
            const {manifest, version} = yield* requireSource(command);
            const entry = manifest.entries.find(({path}) => path === command.path);
            if (entry === undefined) {
              return yield* new FileNotFound({
                message: "The current version has no file with this path.",
              });
            }
            const {content, nextOffset, offset} = yield* readFilePart(
              entry,
              {maximumBytes: maximumProjectFilePartBytes, offset: command.offset},
              false,
              (range) => readRange(entry, range),
            );
            return {
              base64: content,
              mediaType: entry.mediaType,
              nextOffset,
              offset,
              sha256: entry.sha256,
              size: entry.size,
              versionId: version.id,
            };
          },
        );

        return ProjectFileService.of({list, read});
      }),
    );
}

/** Name the declared artifacts that the person can read, and count the others. */
export function describeProjectFiles(
  visibility: ArtifactVisibilityService["Service"],
  principal: Principal,
  projectId: string,
  artifactIds: readonly string[],
): Effect.Effect<DeclaredProjectFiles, ArtifactRepositoryFailure> {
  return Effect.forEach(
    artifactIds,
    (artifactId) =>
      visibility.requireArtifact(principal, projectId, artifactId).pipe(
        Effect.map(({name}) => [{artifactId, name}]),
        Effect.catchTag("ArtifactNotFound", () => Effect.succeed([])),
      ),
    {concurrency: lookupConcurrency},
  ).pipe(Effect.map((found) => {
    const artifacts = found.flat();
    return {artifacts, otherCount: artifactIds.length - artifacts.length};
  }));
}
