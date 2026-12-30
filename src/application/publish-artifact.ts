import { createHash } from "node:crypto";

import { Context, DateTime, Effect, Layer, Schema } from "effect";

import {mayChangeRestriction} from "../core/artifact-visibility.js";
import {
  type ArtifactNotFound,
  type ArtifactRepositoryFailure,
  AuthorizationDenied,
  type BlobStorageFailure,
  type DataQuotaExceeded,
  type IdempotencyConflict,
  type InvalidArtifactIcon,
  InvalidArtifactName,
  type InvalidArtifactTags,
  type InvalidIdempotencyKey,
  type PublishConflict,
  type ProjectArchived,
  type StagingStorageFailure,
  type UploadClosed,
  type UploadExpired,
  type UploadIncomplete,
  type UploadNotFound,
} from "../core/errors.js";
import {type ArtifactPicture, iconText} from "../core/drawn-icon.js";
import type {HashedRuntimeDeclaration} from "../core/artifact-runtime.js";
import type {TemplateSource} from "../core/artifact-template.js";
import type { Principal } from "../core/identity.js";
import {
  accessSettings,
  defaultReviewMode,
  type AccessSetting,
  type CanonicalManifest,
  type PublishedVersion,
  type ReviewMode,
} from "../core/model.js";
import type {
  BlobWrite,
  CommitArtifactVersion,
  CommitNewArtifact,
  IdGenerator,
  PublicationSource,
  StoredBlob,
} from "../core/ports.js";
import type {ManifestFailure} from "./parse-manifest.js";
import {
  type AuthorizationOperations,
  AuthorizationService,
} from "./authorization.js";
import {ArtifactVisibilityService} from "./artifact-visibility.js";
import type { ApplicationClock } from "./application-clock.js";
import {retryAfterBlobRemoval} from "./blob-removal-guard.js";
import {parseChosenIcon} from "./artifact-icons.js";
import {readPageHead, type StoredRangeReader} from "./page-head.js";
import { parseIdempotencyKey } from "./idempotency-key.js";
import { parseArtifactTags } from "./artifact-tags.js";
import type {StorageSpace} from "./storage-space.js";

/** An immutable file source that can be opened during publication. */
export interface PublicationFileSource {
  readonly path: string;
  readonly sha256: string;
  readonly size: number;
  readonly signal?: AbortSignal;
  open(): Effect.Effect<ReadableStream<Uint8Array>, StagingStorageFailure>;
}

/**
 * A file whose bytes are already in the immutable blob store. Only an
 * application service that read the entry from a saved version may create one.
 */
export interface StoredPublicationFile {
  readonly path: string;
  readonly sha256: string;
  readonly size: number;
  readonly stored: true;
}

/** One file of a publication: bytes to store, or bytes already stored. */
export type PublicationFile = PublicationFileSource | StoredPublicationFile;

/** Input for publishing an already parsed and fingerprinted artifact. */
export interface PublishPreparedNewArtifactCommand {
  readonly accessSetting: AccessSetting;
  readonly files: readonly PublicationFile[];
  /** A name of the icon list or an SVG, which goes before the icon of the page. */
  readonly icon?: string | null;
  readonly idempotencyKey: string;
  readonly manifest: CanonicalManifest;
  readonly name: string;
  readonly principal: Principal;
  readonly projectId: string;
  readonly reviewMode?: ReviewMode;
  /** The checked declaration that the artifact starts with. */
  readonly runtime?: HashedRuntimeDeclaration | null;
  readonly source: PublicationSource;
  readonly tags?: readonly string[];
  /** The template of the artifact, with the digest of the call that names it. */
  readonly template?: TemplateSource & {readonly inputDigest: string};
}

/** Input for publishing an already parsed and fingerprinted artifact version. */
export interface PublishPreparedVersionCommand {
  readonly artifactId: string;
  readonly expectedCurrentVersionId: string;
  readonly files: readonly PublicationFile[];
  /** A new icon for the artifact, as a name of the icon list or an SVG. Null keeps the present one. */
  readonly icon?: string | null;
  readonly idempotencyKey: string;
  readonly manifest: CanonicalManifest;
  readonly principal: Principal;
  readonly projectId: string;
  readonly source: PublicationSource;
}

type SourceReadinessFailure =
  | UploadNotFound
  | UploadClosed
  | UploadExpired
  | UploadIncomplete
  | ArtifactRepositoryFailure;

type CommitNewFailure =
  | IdempotencyConflict
  | ProjectArchived
  | SourceReadinessFailure;

type CommitVersionFailure =
  | ArtifactNotFound
  | IdempotencyConflict
  | ProjectArchived
  | PublishConflict
  | SourceReadinessFailure;

/**
 * Repository capabilities required by immutable publication. Reads of existing
 * artifacts and replays come from {@link ArtifactVisibilityService}.
 */
export interface PublishArtifactRepository {
  assertPublicationSourceReady(
    source: PublicationSource,
    manifestDigest: string,
    commitTime: string,
  ): Effect.Effect<void, SourceReadinessFailure>;
  commitNewArtifact(
    command: CommitNewArtifact,
  ): Effect.Effect<PublishedVersion, CommitNewFailure>;
  commitVersion(
    command: CommitArtifactVersion,
  ): Effect.Effect<PublishedVersion, CommitVersionFailure>;
}

/** Immutable blob capability required by publication. */
export interface PublishBlobStorage {
  put(write: BlobWrite): Effect.Effect<StoredBlob, BlobStorageFailure>;
}

/** Dependencies used to construct the publication application service. */
export interface PublishArtifactDependencies {
  readonly blobs: PublishBlobStorage;
  readonly clock: ApplicationClock;
  readonly ids: IdGenerator;
  readonly readRange: StoredRangeReader;
  readonly repository: PublishArtifactRepository;
  readonly storage: Pick<StorageSpace, "requireSpace">;
}

/** Expected failures produced by the publication application service. */
export type PublishArtifactFailure =
  | InvalidArtifactIcon
  | InvalidArtifactName
  | InvalidArtifactTags
  | InvalidIdempotencyKey
  | ManifestFailure
  | IdempotencyConflict
  | SourceReadinessFailure
  | ArtifactNotFound
  | PublishConflict
  | ProjectArchived
  | BlobStorageFailure
  | DataQuotaExceeded
  | StagingStorageFailure
  | AuthorizationDenied;

interface PublishArtifactOperations {
  readonly publishPreparedNew: (
    command: PublishPreparedNewArtifactCommand,
  ) => Effect.Effect<PublishedVersion, PublishArtifactFailure>;
  readonly publishPreparedVersion: (
    command: PublishPreparedVersionCommand,
  ) => Effect.Effect<PublishedVersion, PublishArtifactFailure>;
}

/** Publishes immutable artifacts through deployment-neutral Effect operations. */
export class PublishArtifactService extends Context.Service<
  PublishArtifactService,
  PublishArtifactOperations
>()("artifact-server/application/PublishArtifactService") {
  /** Construct the service from application-owned publication ports. */
  static readonly layer = (
    dependencies: PublishArtifactDependencies,
  ): Layer.Layer<
    PublishArtifactService,
    never,
    ArtifactVisibilityService | AuthorizationService
  > =>
    Layer.effect(
      PublishArtifactService,
      Effect.gen(function*() {
        const authorization = yield* AuthorizationService;
        const visibility = yield* ArtifactVisibilityService;
        return makePublishArtifactService(dependencies, authorization, visibility);
      }),
    );
}

const artifactNameSchema = Schema.Trim.check(Schema.isLengthBetween(1, 200));
const decodeArtifactName = Schema.decodeUnknownEffect(artifactNameSchema);

/** Remove the spaces at both ends of an artifact name, and refuse a name of another length. */
export const parseArtifactName = (
  input: string,
): Effect.Effect<string, InvalidArtifactName> =>
  decodeArtifactName(input).pipe(
    Effect.mapError(() =>
      new InvalidArtifactName({
        message: "Artifact names must contain between 1 and 200 characters.",
      })
    ),
  );

function makePublishArtifactService(
  dependencies: PublishArtifactDependencies,
  authorization: AuthorizationOperations,
  visibility: ArtifactVisibilityService["Service"],
): PublishArtifactOperations {
  const storeFiles = Effect.fn("PublishArtifactService.storeFiles")(
    function*(
      manifest: CanonicalManifest,
      files: readonly PublicationFile[],
    ): Effect.fn.Return<void, BlobStorageFailure | StagingStorageFailure> {
      const sources = publicationSourcesByPath(manifest, files);
      yield* Effect.forEach(
        manifest.entries,
        (entry) => {
          const source = sources.get(entry.path);
          if (source === undefined) {
            return Effect.die(
              new Error(`The publication source for ${entry.path} is missing.`),
            );
          }
          if ("stored" in source) return Effect.void;
          return source.open().pipe(
            Effect.flatMap((body) => {
              const write = {
                body,
                sha256: entry.sha256,
                size: entry.size,
              };
              return dependencies.blobs.put(source.signal === undefined
                ? write
                : {...write, signal: source.signal});
            }),
          );
        },
        {concurrency: 1, discard: true},
      );
    },
  );

  /** The plan of a staged upload already reserved the bytes of its files. */
  const requireSpace = (
    {files, manifest, source}: PublishPreparedNewArtifactCommand | PublishPreparedVersionCommand,
  ) =>
    dependencies.storage.requireSpace({
      bytes: source.kind === "staged_upload"
        ? 0
        : files.reduce((total, file) => "stored" in file ? total : total + file.size, 0),
      files: manifest.entries.length,
    });

  const publishPreparedNew = Effect.fn(
    "PublishArtifactService.publishPreparedNew",
  )(function*(
    command: PublishPreparedNewArtifactCommand,
  ): Effect.fn.Return<PublishedVersion, PublishArtifactFailure> {
    yield* authorization.requireArtifactCreation(command.principal);
    // The creator becomes the owner, so only a person can start one restricted:
    // a service principal could never see what it created.
    if (
      command.accessSetting === accessSettings.restricted &&
      !mayChangeRestriction(command.principal, {
        ownerPrincipalId: command.principal.id,
      })
    ) {
      return yield* new AuthorizationDenied({
        message: "Only a person can publish an artifact that only they can see.",
      });
    }
    const name = yield* parseArtifactName(command.name);
    const idempotencyKey = yield* parseIdempotencyKey(command.idempotencyKey);
    const tags = yield* parseArtifactTags(command.tags ?? []);
    const chosenIcon = yield* parseChosenIcon(command.icon);
    const reviewMode = command.reviewMode ?? defaultReviewMode;
    const runtime = command.runtime ?? null;
    // The template can change before a retry, so its caller gives the digest.
    const inputDigest = command.template?.inputDigest ?? newArtifactInputDigest({
      accessSetting: command.accessSetting,
      chosenIcon,
      manifest: command.manifest,
      name,
      principalId: command.principal.id,
      projectId: command.projectId,
      reviewMode,
      runtime,
      tags,
    });
    const replayed = yield* visibility.findReplayedPublication(
      command.principal,
      command.projectId,
      idempotencyKey,
      inputDigest,
    );
    if (replayed !== null) return replayed;

    const sourceCheckTime = DateTime.formatIso(yield* dependencies.clock.now);
    yield* dependencies.repository.assertPublicationSourceReady(
      command.source,
      command.manifest.digest,
      sourceCheckTime,
    );
    yield* requireSpace(command);
    return yield* retryAfterBlobRemoval(Effect.gen(function*() {
      yield* storeFiles(command.manifest, command.files);
      const {description, icon} = yield* readPageHead(
        command.manifest,
        dependencies.readRange,
      );

      const createdAt = DateTime.formatIso(yield* dependencies.clock.now);

      return yield* dependencies.repository.commitNewArtifact({
        accessSetting: command.accessSetting,
        artifactId: dependencies.ids.artifactId(),
        chosenIcon,
        contentToken: dependencies.ids.contentToken(),
        createdAt,
        description,
        icon,
        idempotencyKey,
        inputDigest,
        manifest: command.manifest,
        name,
        principalId: command.principal.id,
        projectId: command.projectId,
        authorizedByPrincipalId: command.principal.authorizedByPrincipalId,
        source: command.source,
        reviewMode,
        runtime,
        tags,
        template: command.template,
        versionId: dependencies.ids.versionId(),
      });
    }));
  });

  const publishPreparedVersion = Effect.fn(
    "PublishArtifactService.publishPreparedVersion",
  )(function*(
    command: PublishPreparedVersionCommand,
  ): Effect.fn.Return<PublishedVersion, PublishArtifactFailure> {
    yield* visibility.requireCurrentVersion(
      command.principal,
      command.projectId,
      command.artifactId,
    );
    yield* authorization.requireVersionPublication(
      command.principal,
    );
    const idempotencyKey = yield* parseIdempotencyKey(command.idempotencyKey);
    const chosenIcon = yield* parseChosenIcon(command.icon);
    const inputDigest = artifactVersionInputDigest({
      artifactId: command.artifactId,
      chosenIcon,
      expectedCurrentVersionId: command.expectedCurrentVersionId,
      manifest: command.manifest,
      principalId: command.principal.id,
      projectId: command.projectId,
    });
    const replayed = yield* visibility.findReplayedPublication(
      command.principal,
      command.projectId,
      idempotencyKey,
      inputDigest,
    );
    if (replayed !== null) return replayed;

    const sourceCheckTime = DateTime.formatIso(yield* dependencies.clock.now);
    yield* dependencies.repository.assertPublicationSourceReady(
      command.source,
      command.manifest.digest,
      sourceCheckTime,
    );
    yield* requireSpace(command);
    return yield* retryAfterBlobRemoval(Effect.gen(function*() {
      yield* storeFiles(command.manifest, command.files);
      const {description, icon} = yield* readPageHead(
        command.manifest,
        dependencies.readRange,
      );

      const createdAt = DateTime.formatIso(yield* dependencies.clock.now);

      return yield* dependencies.repository.commitVersion({
        artifactId: command.artifactId,
        chosenIcon,
        contentToken: dependencies.ids.contentToken(),
        createdAt,
        description,
        icon,
        expectedCurrentVersionId: command.expectedCurrentVersionId,
        idempotencyKey,
        inputDigest,
        manifest: command.manifest,
        principalId: command.principal.id,
        projectId: command.projectId,
        authorizedByPrincipalId: command.principal.authorizedByPrincipalId,
        source: command.source,
        versionId: dependencies.ids.versionId(),
      });
    }));
  });

  return PublishArtifactService.of({
    publishPreparedNew,
    publishPreparedVersion,
  });
}

interface NewArtifactDigestInput {
  readonly accessSetting: AccessSetting;
  readonly chosenIcon: ArtifactPicture | null;
  readonly manifest: CanonicalManifest;
  readonly name: string;
  readonly principalId: string;
  readonly projectId: string;
  readonly reviewMode: ReviewMode;
  readonly runtime: HashedRuntimeDeclaration | null;
  readonly tags: readonly string[];
}

interface ArtifactVersionDigestInput {
  readonly artifactId: string;
  readonly chosenIcon: ArtifactPicture | null;
  readonly expectedCurrentVersionId: string;
  readonly manifest: CanonicalManifest;
  readonly principalId: string;
  readonly projectId: string;
}

function newArtifactInputDigest(input: NewArtifactDigestInput): string {
  const value = {
    accessSetting: input.accessSetting,
    manifestDigest: input.manifest.digest,
    name: input.name,
    principalId: input.principalId,
    projectId: input.projectId,
    tags: input.tags,
  };
  // The default mode is not in the digest, so a retry without a mode still
  // matches a request from before the default changed to Interact.
  const canonicalInput = JSON.stringify({
    ...input.reviewMode === defaultReviewMode
      ? value
      : {...value, reviewMode: input.reviewMode},
    ...iconDigestInput(input.chosenIcon),
    ...runtimeDigestInput(input.runtime),
  });
  return createHash("sha256").update(canonicalInput).digest("hex");
}

/** Without a chosen icon, a retry still matches a request from before this option. */
const iconDigestInput = (icon: ArtifactPicture | null) =>
  icon === null ? {} : {icon: iconText(icon)};

/** Without a declaration, a retry still matches a request from before this option. */
const runtimeDigestInput = (runtime: HashedRuntimeDeclaration | null) =>
  runtime === null ? {} : {runtime: runtime.declarationHash};

function artifactVersionInputDigest(input: ArtifactVersionDigestInput): string {
  const canonicalInput = JSON.stringify({
    artifactId: input.artifactId,
    expectedCurrentVersionId: input.expectedCurrentVersionId,
    manifestDigest: input.manifest.digest,
    principalId: input.principalId,
    projectId: input.projectId,
    ...iconDigestInput(input.chosenIcon),
  });
  return createHash("sha256").update(canonicalInput).digest("hex");
}

function publicationSourcesByPath(
  manifest: CanonicalManifest,
  files: readonly PublicationFile[],
): ReadonlyMap<string, PublicationFile> {
  const manifestByPath = new Map(
    manifest.entries.map((entry) => [entry.path, entry] as const),
  );
  const sources = new Map<string, PublicationFile>();
  for (const file of files) {
    const entry = manifestByPath.get(file.path);
    if (
      entry === undefined ||
      sources.has(file.path) ||
      file.sha256 !== entry.sha256 ||
      file.size !== entry.size
    ) {
      throw new Error("Publication file sources do not match the canonical manifest.");
    }
    sources.set(file.path, file);
  }
  if (sources.size !== manifestByPath.size) {
    throw new Error("Publication file sources do not match the canonical manifest.");
  }
  return sources;
}
