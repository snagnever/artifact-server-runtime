import {Effect} from "effect";

import {
  type ArtifactNotFound,
  type ArtifactRepositoryFailure,
  type AuthorizationDenied,
  InvalidFileInput,
  PublishConflict,
} from "../core/errors.js";
import type {Principal} from "../core/identity.js";
import type {
  ArtifactVersion,
  CanonicalManifest,
  ManifestEntry,
  ProjectRecord,
  RoutingMode,
} from "../core/model.js";
import {maximumDeclaredFiles} from "../core/publishing-limits.js";
import type {ArtifactVisibilityService} from "./artifact-visibility.js";
import type {AuthorizationOperations} from "./authorization.js";
import {type ManifestFailure, parseManifest} from "./parse-manifest.js";
import type {
  ProjectManagementFailure,
  ProjectManagementService,
} from "./project-management.js";
import type {PublicationFile} from "./publish-artifact.js";

/** The version that a new version starts from. */
export interface VersionBase {
  /** Whether the base is still the current version of the artifact. */
  readonly current: boolean;
  readonly projectId: string;
  readonly saved: ArtifactVersion;
}

/** The artifact and the version that a caller wants to change. */
export interface VersionBaseCommand {
  readonly artifactId: string;
  readonly expectedCurrentVersionId: string;
  readonly principal: Principal;
  readonly projectId: string | null;
}

/** The files and the manifest of a version that is ready to commit. */
export interface PreparedVersion {
  readonly files: readonly PublicationFile[];
  readonly manifest: CanonicalManifest;
}

/** One new file with its manifest entry and the bytes to store. */
export interface WrittenFile {
  readonly entry: Omit<ManifestEntry, "disposition">;
  readonly source: PublicationFile;
}

/** Expected failures of a read of the base. */
export type VersionBaseFailure =
  | ArtifactNotFound
  | ArtifactRepositoryFailure
  | AuthorizationDenied
  | ProjectManagementFailure
  | PublishConflict;

/** Reads of the versions that new versions start from. */
export interface VersionBases {
  /** Read the base for a caller that may publish to the artifact. */
  readonly require: (
    command: VersionBaseCommand,
  ) => Effect.Effect<VersionBase, VersionBaseFailure>;
  readonly resolveProject: (
    principal: Principal,
    projectId: string | null,
  ) => Effect.Effect<ProjectRecord, ProjectManagementFailure>;
}

/** Build the base reads over the shared visibility and authorization rules. */
export function makeVersionBases(
  authorization: AuthorizationOperations,
  projects: ProjectManagementService["Service"],
  visibility: ArtifactVisibilityService["Service"],
): VersionBases {
  // An explicit project can be archived after a successful publication. The
  // repository replays that exact result and rejects each new publication.
  const resolveProject: VersionBases["resolveProject"] = (principal, projectId) =>
    projectId === null
      ? projects.resolveActiveProject({principal, projectId})
      : projects.getProject({principal, projectId});

  const require = Effect.fn("VersionBases.require")(function*(
    command: VersionBaseCommand,
  ): Effect.fn.Return<VersionBase, VersionBaseFailure> {
    const project = yield* resolveProject(command.principal, command.projectId);
    const {artifact, saved} = yield* visibility.findVersion(
      command.principal,
      project.id,
      command.artifactId,
      command.expectedCurrentVersionId,
    );
    yield* authorization.requireVersionPublication(command.principal);
    if (saved === null) {
      return yield* new PublishConflict({
        message: `The artifact moved to version ${artifact.currentVersionId}.`,
      });
    }
    return {
      current: artifact.currentVersionId === saved.version.id,
      projectId: project.id,
      saved,
    };
  });

  return {require, resolveProject};
}

const inputFailureTags = [
  "FileAlreadyExists",
  "FileNotEditable",
  "FileNotFound",
  "InvalidFileInput",
  "TextNotFound",
  "TextNotUnique",
] as const;

/**
 * Prepare a new version from the version that the caller expects.
 *
 * The base is not the newest version, so an exact retry prepares the same
 * manifest and gets its original result. If the base is no longer current, a
 * failure to prepare is a conflict.
 */
export function prepareFromBase<Failure extends {readonly _tag: string}>(
  base: VersionBase,
  prepare: Effect.Effect<PreparedVersion, Failure>,
): Effect.Effect<PreparedVersion, Failure | PublishConflict> {
  return prepare.pipe(Effect.mapError((failure) =>
    base.current || !inputFailureTags.some((tag) => tag === failure._tag)
      ? failure
      : new PublishConflict({
        message: "The expected version is no longer the current version of the artifact.",
      })
  ));
}

/** Build the manifest of a version from stored files and new files. */
export const prepareVersion = Effect.fnUntraced(function*(input: {
  readonly entryPath: string;
  readonly routingMode: RoutingMode;
  /** Entries of saved versions that the caller may read. */
  readonly stored: readonly WrittenFile["entry"][];
  readonly written: readonly WrittenFile[];
}): Effect.fn.Return<PreparedVersion, InvalidFileInput | ManifestFailure> {
  const files = [...input.stored, ...input.written.map(({entry}) => entry)];
  if (files.length > maximumDeclaredFiles) {
    return yield* new InvalidFileInput({
      message: `A version can have at most ${maximumDeclaredFiles} files.`,
    });
  }
  const manifest = yield* parseManifest({
    entryPath: input.entryPath,
    files,
    routingMode: input.routingMode,
  });
  return {
    files: [
      ...input.stored.map(({path, sha256, size}) => ({
        path,
        sha256,
        size,
        stored: true as const,
      })),
      ...input.written.map(({source}) => source),
    ],
    manifest,
  };
});
