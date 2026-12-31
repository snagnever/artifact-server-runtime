import {createHash, randomUUID, timingSafeEqual} from "node:crypto";

import { DateTime, Effect, Layer, Redacted } from "effect";

import {
  type ArtifactViewerDirectory,
  ArtifactVisibilityService,
  type ArtifactVisibilityDependencies,
} from "../application/artifact-visibility.js";

import {
  AuthenticationService,
  type BearerCredentialVerifier,
  type ExternalMcpBearerVerifier,
} from "../application/authentication.js";
import {
  digestIdentitySecret,
  InstallationAccessService,
  type InstallationAccessDependencies,
} from "../application/installation-access.js";
import {
  defaultSessionLifetimeHours,
  sessionLifetimeMillisecondsFromHours,
} from "../core/session-lifetime.js";
import {
  type InteractiveIdentityProvider,
  InteractiveLoginService,
} from "../application/interactive-login.js";
import {
  type AgentDispatchDependencies,
  type AgentDispatchRepositoryFailure,
  AgentDispatchService,
} from "../application/agent-dispatch.js";
import {
  type ArtifactCommentDependencies,
  ArtifactCommentService,
  type CommentRepositoryFailure,
} from "../application/artifact-comments.js";
import {
  type ArtifactManagementDependencies,
  ArtifactManagementService,
} from "../application/artifact-management.js";
import type {ArtifactDataService} from "../application/artifact-data.js";
import type {CommentMentionService} from "../application/comment-mentions.js";
import type {CommentWatchService} from "../application/comment-watch.js";
import type {ArtifactTemplateService} from "../application/artifact-template.js";
import type {AiConnectionService} from "../application/ai-connections.js";
import type {AppearanceService} from "../application/appearance.js";
import type {DesignSystemService} from "../application/design-systems.js";
import type {ArtifactStatisticsService} from "../application/artifact-statistics.js";
import type {ProjectAccessService} from "../application/project-access.js";
import type {GeneratorService} from "../application/generators.js";
import type {PageReportService} from "../application/page-reports.js";
import type {ArtifactLibraryService} from "../application/artifact-library.js";
import type {ArtifactLibraryRepository} from "../core/artifact-library.js";
import {createArtifactLibraryLayer} from "./create-artifact-library-layer.js";
import {createCommentMentionLayer} from "./create-comment-mention-layer.js";
import {createCommentWatchLayer} from "./create-comment-watch-layer.js";
import {createPageQuestionLayer} from "./create-page-question-layer.js";
import {createArtifactTemplateLayer} from "./create-artifact-template-layer.js";
import {createAiConnectionLayer} from "./create-ai-connection-layer.js";
import {createAppearanceLayer} from "./create-appearance-layer.js";
import {createDesignSystemLayer} from "./create-design-system-layer.js";
import type {StorageQuota} from "../core/service-limits.js";
import {makeStorageSpace} from "../application/storage-space.js";
import type {CredentialAccepted} from "../application/authentication.js";
import {createGeneratorLayer} from "./create-generator-layer.js";
import {createArtifactStatisticsLayer} from "./create-artifact-statistics-layer.js";
import {createPageReportLayer} from "./create-page-report-layer.js";
import {
  createProjectAccessLayer,
  projectAccessStorage,
} from "./create-project-access-layer.js";
import {createArtifactDataLayer} from "./create-artifact-data-layer.js";
import {createPageCapabilityLayer} from "./create-page-capability-layer.js";
import type {ArtifactCapabilityService} from "../application/artifact-capability.js";
import type {PagePresenceService} from "../application/page-presence.js";
import type {UploadedFileService} from "../application/uploaded-files.js";
import type {ArtifactPeopleService} from "../application/artifact-people.js";
import {
  type ArtifactRuntimeDependencies,
  ArtifactRuntimeService,
} from "../application/artifact-runtime.js";
import {ArtifactFileService} from "../application/artifact-files.js";
import {ArtifactTextService} from "../application/artifact-text.js";
import {PageMessageService} from "../application/page-messages.js";
import {PagePublicationService} from "../application/page-publication.js";
import type {PageQuestionService} from "../application/page-questions.js";
import {ProjectFileService} from "../application/project-files.js";
import { AuthorizationService } from "../application/authorization.js";
import {
  type CompareArtifactDependencies,
  CompareArtifactService,
} from "../application/compare-artifact.js";
import {
  type ContentAccessDependencies,
  ContentAccessService,
} from "../application/content-access.js";
import {storeBlob} from "../application/blob-removal-guard.js";
import {DeletedDataRemovalService} from "../application/deleted-data-removal.js";
import {ExpiredStagingCleanupService} from
  "../application/expired-staging-cleanup.js";
import {
  type GitHistoryAccessDependencies,
  GitHistoryAccessService,
} from "../application/git-history-access.js";

import {
  disabledLinkedArtifactLayer,
  type LinkedArtifactConfiguration,
  type LinkedSourceEngineOperations,
  LinkedArtifactService,
} from "../application/linked-artifacts.js";
import {
  type PublishArtifactDependencies,
  PublishArtifactService,
} from "../application/publish-artifact.js";
import {
  type StagedUploadDependencies,
  StagedUploadService,
} from "../application/staged-upload.js";
import {
  type ProjectManagementDependencies,
  ProjectManagementService,
} from "../application/project-management.js";
import {
  type ProjectGitHistoryDependencies,
  type ProjectGitHistoryStore,
  ProjectGitHistoryService,
} from "../application/project-git-history.js";
import {
  type ListPublicLinks,
  type PublicLinkAdministrationRepository,
  PublicLinkAdministrationService,
  type PublicLinkInventoryPage,
} from "../application/public-link-administration.js";
import {
  AgentDispatchNotFound,
  AgentNotFound,
  ArtifactNotFound,
  ArtifactMutationConflict,
  ArtifactRepositoryFailure,
  AuthenticationRequired,
  BlobStorageFailure,
  CommentNotFound,
  CommentResolved,
  DispatchStateConflict,
  IdempotencyConflict,
  IdentityConflict,
  IdentityNotFound,
  IdentityRepositoryFailure,
  InvalidComment,
  InvalidDispatch,
  PublishConflict,
  ProjectConflict,
  PublicLinkBlocked,
  ProjectArchived,
  ProjectNotFound,
  LoginAttemptRejected,
  StagingStorageFailure,
  UploadClosed,
  UploadExpired,
  UploadFileNotFound,
  UploadIncomplete,
  UploadNotFound,
  UploadedFileMismatch,
  VersionNotFound,
} from "../core/errors.js";
import {
  membershipRoles,
  principalCapabilities,
  principalKinds,
  type Principal,
  localApiTokenPrincipalId,
} from "../core/identity.js";
import {defaultDocumentLimits, type DocumentLimits} from
  "../core/artifact-data.js";
import type {
  AgentDispatchRepository,
  ArtifactDataRepository,
  ArtifactRepository,
  ArtifactRuntimeRepository,
  BlobByteRange,
  BlobStore,
  Clock,
  CommentRepository,
  ContentSessionRepository,
  IdGenerator,
  ProjectRepository,
  SourceBindingRepository,
  StagedUploadRepository,
  PagePresenceRepository,
  UploadedFileRepository,
  StagingStore,
} from "../core/ports.js";
import type {GroupRolePolicy} from "../core/group-role-policy.js";
import type {IdentityRepository} from "../core/identity-ports.js";
import type {ExternalIdentityAdmissionPolicy} from "../core/installation-identity.js";
import type { ManifestEntry } from "../core/model.js";
import {randomBase64Url} from "../core/random.js";
import {uploadGrantPrefix} from "../core/upload-grant.js";
import { FileVerificationError } from "../storage/verified-file.js";
import {defaultStagingCleanupPolicy} from
  "../lifecycle/staging-cleanup.js";
import {
  disabledGitHistoryCapability,
  fixedGitHistoryCapabilityReader,
  type GitHistoryCapabilityReader,
} from "../git-history/git-history-capability.js";
import type {
  GitHistoryMirrorStore,
  GitHistoryProvider,
} from "../git-history/git-history-mirror.js";

/** Concrete Node adapters reused by the Effect application layer. */
export interface ApplicationAdapters {
  readonly apiToken: Redacted.Redacted | null;
  readonly blobs: BlobStore;
  readonly bootstrapAdministratorEmail: string;
  readonly externalIdentityAdmissionPolicy?: ExternalIdentityAdmissionPolicy;
  readonly clock: Clock;
  readonly externalApiBearerVerifier: BearerCredentialVerifier | null;
  readonly externalMcpBearerVerifier: BearerCredentialVerifier | null;
  readonly externalMcpOAuthVerifier: ExternalMcpBearerVerifier | null;
  /** Issuer groups that admit people and set their role; absent keeps admission manual. */
  readonly groupRolePolicy?: GroupRolePolicy | null;
  /**
   * Agent-dispatch persistence. Every backend implements the dispatch tables,
   * so omitting the slot is a compile error rather than a runtime failure.
   */
  readonly dispatches: AgentDispatchRepository;
  /** Learns which person a credential belongs to, after each valid check. */
  readonly credentialAccepted?: CredentialAccepted | undefined;
  /** Limits for the documents of each artifact; absent keeps the defaults. */
  readonly documentLimits?: DocumentLimits;
  /** Persistence for the documents of artifacts. */
  readonly documents: ArtifactDataRepository;
  /** Persistence for folders, pins, and templates. */
  readonly library: ArtifactLibraryRepository;
  /** Persistence for the records of uploaded files. */
  readonly files: UploadedFileRepository;
  /** Persistence for the presence and the events of pages. */
  readonly presence: PagePresenceRepository;
  readonly ids: IdGenerator;
  readonly identityRepository: IdentityRepository;
  readonly installationId: string;
  readonly interactiveIdentityProvider: InteractiveIdentityProvider | null;
  /** Live optional-provider state used to guard project enablement. */
  readonly gitHistory?: GitHistoryCapabilityReader;
  /** Optional managed provider used only after application authorization. */
  readonly gitHistoryProvider?: GitHistoryProvider;
  /**
   * Linked-artifact adapters, present only on a local deployment that has
   * enabled the capability. Absent, every runtime still provides the
   * linked-artifact service through its disabled layer, which answers the
   * stable capability-unavailable shape.
   */
  readonly linked?: LinkedApplicationAdapters;
  readonly localBootstrapCredential: Redacted.Redacted | null;
  readonly protectBootstrapAdministrator: boolean;
  readonly repository: ArtifactRepository &
    ArtifactRuntimeRepository &
    CommentRepository &
    ContentSessionRepository &
    ProjectRepository &
    ProjectGitHistoryStore &
    GitHistoryMirrorStore &
    PublicLinkInventoryStore &
    StagedUploadRepository;
  /** Absolute lifetime of a browser application session. */
  readonly sessionLifetimeMilliseconds?: number | undefined;
  readonly staging: StagingStore;
  /** What the stored files of the installation can use; absent is no quota. */
  readonly storageQuota?: StorageQuota | null;
  readonly stagingCleanupPolicy?: {
    readonly concurrency: number;
    readonly deletedDataRetentionDays: number | null;
    readonly settleDelayMilliseconds: number;
  };
}

/** Node-only linked-artifact adapters supplied by the local deployment. */
export interface LinkedApplicationAdapters {
  readonly bindings: SourceBindingRepository;
  readonly configuration: LinkedArtifactConfiguration;
  readonly engine: LinkedSourceEngineOperations;
}

interface PublicLinkInventoryStore {
  readonly listPublicLinks: (
    command: ListPublicLinks,
  ) => Promise<PublicLinkInventoryPage>;
}

/** Build Node application services over the selected persistence adapters. */
export function createApplicationLayer(
  adapters: ApplicationAdapters,
): Layer.Layer<
  | AgentDispatchService
  | ArtifactCapabilityService
  | ArtifactDataService
  | ArtifactLibraryService
  | ArtifactTemplateService
  | CommentMentionService
  | CommentWatchService
  | ArtifactPeopleService
  | PagePresenceService
  | UploadedFileService
  | AuthenticationService
  | ArtifactCommentService
  | ArtifactManagementService
  | ArtifactRuntimeService
  | ArtifactFileService
  | ArtifactTextService
  | PageMessageService
  | PagePublicationService
  | PageQuestionService
  | AiConnectionService
  | AppearanceService
  | DesignSystemService
  | ArtifactStatisticsService
  | GeneratorService
  | PageReportService
  | ProjectAccessService
  | ProjectFileService
  | ArtifactVisibilityService
  | AuthorizationService
  | CompareArtifactService
  | ContentAccessService
  | ExpiredStagingCleanupService
  | DeletedDataRemovalService
  | GitHistoryAccessService
  | InstallationAccessService
  | InteractiveLoginService
  | LinkedArtifactService
  | PublishArtifactService
  | ProjectGitHistoryService
  | ProjectManagementService
  | PublicLinkAdministrationService
  | StagedUploadService
> {
  const clock = {
    now: Effect.sync(() => DateTime.makeUnsafe(adapters.clock.now())),
  };
  const readStoredRange = (
    entry: Pick<ManifestEntry, "sha256" | "size">,
    range: BlobByteRange,
  ) => Effect.tryPromise({
    try: () => readBlobRange(adapters.blobs, entry, range),
    catch: (cause) => new BlobStorageFailure({cause, operation: "open"}),
  });
  const storage = makeStorageSpace(
    adapters.storageQuota ?? null,
    Effect.tryPromise({
      try: () => adapters.repository.storageUsage.readStorageUsage(),
      catch: (cause) => repositoryFailure("readStorageUsage", cause),
    }),
  );
  const publishDependencies: PublishArtifactDependencies = {
    storage,
    blobs: {
      put: (write) =>
        storeBlob(adapters.blobs, adapters.repository.deletedData, write),
    },
    clock,
    ids: adapters.ids,
    readRange: readStoredRange,
    repository: {
      assertPublicationSourceReady: (source, manifestDigest, commitTime) =>
        Effect.tryPromise({
          try: () =>
            adapters.repository.assertPublicationSourceReady(
              source,
              manifestDigest,
              commitTime,
            ),
          catch: classifySourceReadinessFailure,
        }),
      commitNewArtifact: (command) =>
        Effect.tryPromise({
          try: () => adapters.repository.commitNewArtifact(command),
          catch: classifyCommitNewFailure,
        }),
      commitVersion: (command) =>
        Effect.tryPromise({
          try: () => adapters.repository.commitVersion(command),
          catch: classifyCommitVersionFailure,
        }),
    },
  };
  // The only place raw artifact reads are handed to the application layer:
  // every service reads artifacts through the visibility gate built on these.
  const memberDirectory: ArtifactViewerDirectory = {
    findMembership: (principalId) => Effect.tryPromise({
      try: async () => {
        const member = await adapters.identityRepository.findMember(
          adapters.installationId,
          principalId,
        );
        return member === null
          ? null
          : {role: member.role, status: member.status};
      },
      catch: (cause) => repositoryFailure("findArtifactViewer", cause),
    }),
  };
  const {
    findEntry: findProjectEntry,
    listPeople: listProjectPeople,
  } = projectAccessStorage(adapters.repository.projectAccess);
  const visibilityDependencies: ArtifactVisibilityDependencies = {
    directory: memberDirectory,
    repository: {
      findProjectEntry,
      listProjectPeople,
      findArtifact: (projectId, artifactId) =>
        Effect.tryPromise({
          try: () => adapters.repository.findArtifact(projectId, artifactId),
          catch: (cause) => repositoryFailure("findArtifact", cause),
        }),
      findArtifactForAdministration: (projectId, artifactId) =>
        Effect.tryPromise({
          try: () =>
            adapters.repository.findArtifactForAdministration(
              projectId,
              artifactId,
            ),
          catch: (cause) =>
            repositoryFailure("findArtifactForAdministration", cause),
        }),
      findCurrentVersion: (projectId, artifactId) =>
        Effect.tryPromise({
          try: () => adapters.repository.findCurrentVersion(projectId, artifactId),
          catch: (cause) => repositoryFailure("findCurrentVersion", cause),
        }),
      findIdempotentPublication: (projectId, idempotencyKey, inputDigest) =>
        Effect.tryPromise({
          try: () =>
            adapters.repository.findIdempotentPublication(
              projectId,
              idempotencyKey,
              inputDigest,
            ),
          catch: (cause) =>
            cause instanceof IdempotencyConflict
              ? cause
              : repositoryFailure("findIdempotentPublication", cause),
        }),
      findVersionRecord: (projectId, artifactId, versionId) =>
        Effect.tryPromise({
          try: () =>
            adapters.repository.findVersionRecord(
              projectId,
              artifactId,
              versionId,
            ),
          catch: (cause) => repositoryFailure("findVersionRecord", cause),
        }),
      listArtifactVersions: (projectId, artifactId) =>
        Effect.tryPromise({
          try: () => adapters.repository.listArtifactVersions(projectId, artifactId),
          catch: (cause) => repositoryFailure("listArtifactVersions", cause),
        }),
    },
  };
  const stagedDependencies: StagedUploadDependencies = {
    storage,
    clock,
    ids: adapters.ids,
    secrets: {
      digest: (token) =>
        createHash("sha256").update(Redacted.value(token)).digest("hex"),
      issue: () => {
        const token = `${uploadGrantPrefix}${randomBase64Url(32)}`;
        return {
          digest: createHash("sha256").update(token).digest("hex"),
          token: Redacted.make(token, {label: "upload-grant"}),
        };
      },
    },
    staging: {
      open: (uploadId, storageToken) =>
        Effect.tryPromise({
          try: () => adapters.staging.open(uploadId, storageToken),
          catch: (cause) =>
            new StagingStorageFailure({cause, operation: "open"}),
        }),
      put: (write) =>
        Effect.tryPromise({
          try: (fiberSignal) => adapters.staging.put({
            ...write,
            signal: combineAbortSignals(fiberSignal, write.signal),
          }),
          catch: (cause) =>
            cause instanceof FileVerificationError
              ? new UploadedFileMismatch({
                message:
                  "The uploaded bytes do not match the declared size and SHA-256 fingerprint.",
              })
              : new StagingStorageFailure({cause, operation: "put"}),
        }),
      remove: (uploadId, storageToken) =>
        Effect.tryPromise({
          try: () => adapters.staging.remove(uploadId, storageToken),
          catch: (cause) =>
            new StagingStorageFailure({cause, operation: "remove"}),
        }),
    },
    uploads: {
      createStagedUpload: (command) =>
        Effect.tryPromise({
          try: () => adapters.repository.createStagedUpload(command),
          catch: (cause) => cause instanceof ProjectArchived
            ? cause
            : repositoryFailure("createStagedUpload", cause),
        }),
      findStagedUpload: (projectId, uploadId, principalId) =>
        Effect.tryPromise({
          try: () =>
            adapters.repository.findStagedUpload(
              projectId,
              uploadId,
              principalId,
            ),
          catch: (cause) => repositoryFailure("findStagedUpload", cause),
        }),
      findStagedUploadGrant: (uploadId) =>
        Effect.tryPromise({
          try: () => adapters.repository.findStagedUploadGrant(uploadId),
          catch: (cause) => repositoryFailure("findStagedUploadGrant", cause),
        }),
      listExpiredStagedUploads: (expiredBefore, limit) =>
        Effect.tryPromise({
          try: () => adapters.repository.listExpiredStagedUploads(
            expiredBefore,
            limit,
          ),
          catch: (cause) => repositoryFailure(
            "listExpiredStagedUploads",
            cause,
          ),
        }),
      markStagedFileUploaded: (
        projectId,
        uploadId,
        principalId,
        storageToken,
        uploadedAt,
      ) =>
        Effect.tryPromise({
          try: () =>
            adapters.repository.markStagedFileUploaded(
              projectId,
              uploadId,
              principalId,
              storageToken,
              uploadedAt,
            ),
          catch: (cause) => {
            if (
              cause instanceof UploadNotFound ||
              cause instanceof UploadClosed ||
              cause instanceof UploadFileNotFound ||
              cause instanceof UploadExpired ||
              cause instanceof ProjectArchived
            ) {
              return cause;
            }
            return repositoryFailure("markStagedFileUploaded", cause);
          },
        }),
      removeExpiredStagedUpload: (uploadId, expiredBefore) =>
        Effect.tryPromise({
          try: () => adapters.repository.removeExpiredStagedUpload(
            uploadId,
            expiredBefore,
          ),
          catch: (cause) => repositoryFailure(
            "removeExpiredStagedUpload",
            cause,
          ),
        }),
    },
  };
  const projectDependencies: ProjectManagementDependencies = {
    clock,
    ids: adapters.ids,
    installationId: adapters.installationId,
    repository: {
      createProject: (command) => Effect.tryPromise({
        try: () => adapters.repository.createProject(command),
        catch: (cause) => cause instanceof ProjectConflict
          ? cause
          : repositoryFailure("createProject", cause),
      }),
      findProject: (projectId) => Effect.tryPromise({
        try: () => adapters.repository.findProject(projectId),
        catch: (cause) => repositoryFailure("findProject", cause),
      }),
      findProjectEntry,
      listProjects: (scope) => Effect.tryPromise({
        try: () => adapters.repository.listProjects(scope),
        catch: (cause) => repositoryFailure("listProjects", cause),
      }),
      renameProject: (command) => Effect.tryPromise({
        try: () => adapters.repository.renameProject(command),
        catch: (cause) => cause instanceof ProjectNotFound
          ? cause
          : repositoryFailure("renameProject", cause),
      }),
      setProjectArchive: (command) => Effect.tryPromise({
        try: () => adapters.repository.setProjectArchive(command),
        catch: (cause) =>
          cause instanceof ProjectNotFound || cause instanceof ProjectConflict
            ? cause
            : repositoryFailure("setProjectArchive", cause),
      }),
    },
  };
  const projectGitHistoryDependencies: ProjectGitHistoryDependencies = {
    clock,
    provider: adapters.gitHistory ?? fixedGitHistoryCapabilityReader(
      disabledGitHistoryCapability(),
    ),
    repository: {
      estimateProjectGitHistory: (projectId, limits) => Effect.tryPromise({
        try: () => adapters.repository.estimateProjectGitHistory(projectId, limits),
        catch: (cause) => repositoryFailure("estimateProjectGitHistory", cause),
      }),
      readProjectGitHistorySetting: (projectId) => Effect.tryPromise({
        try: () => adapters.repository.readProjectGitHistorySetting(projectId),
        catch: (cause) => repositoryFailure("readProjectGitHistorySetting", cause),
      }),
      readProjectGitHistoryProgress: (projectId) => Effect.tryPromise({
        try: () => adapters.repository.readProjectGitHistoryProgress(projectId),
        catch: (cause) => repositoryFailure("readProjectGitHistoryProgress", cause),
      }),
      storeProjectGitHistorySetting: (setting) => Effect.tryPromise({
        try: () => adapters.repository.storeProjectGitHistorySetting(setting),
        catch: (cause) => repositoryFailure("storeProjectGitHistorySetting", cause),
      }),
    },
  };
  const gitHistoryAccessDependencies: GitHistoryAccessDependencies = {
    provider: adapters.gitHistoryProvider ?? null,
    repository: {
      findGitHistoryRepository: (projectId, artifactId) => Effect.tryPromise({
        try: () => adapters.repository.findGitHistoryRepository(projectId, artifactId),
        catch: (cause) => repositoryFailure("findGitHistoryRepository", cause),
      }),
      readProjectGitHistorySetting: (projectId) => Effect.tryPromise({
        try: () => adapters.repository.readProjectGitHistorySetting(projectId),
        catch: (cause) => repositoryFailure("readProjectGitHistorySetting", cause),
      }),
    },
  };
  const managementDependencies: ArtifactManagementDependencies = {
    clock,
    members: memberDirectory,
    repository: {
      changeAccessSetting: (command) =>
        Effect.tryPromise({
          try: () => adapters.repository.changeAccessSetting(command),
          catch: (cause) => cause instanceof PublicLinkBlocked
            ? cause
            : classifyChangeAccessFailure(cause),
        }),
      changeReviewMode: (command) =>
        Effect.tryPromise({
          try: () => adapters.repository.changeReviewMode(command),
          catch: classifyChangeReviewModeFailure,
        }),
      changeTags: (command) =>
        Effect.tryPromise({
          try: () => adapters.repository.changeTags(command),
          catch: classifyChangeTagsFailure,
        }),
      deleteArtifact: (command) =>
        Effect.tryPromise({
          try: () => adapters.repository.deleteArtifact(command),
          catch: classifyDeleteFailure,
        }),
      listArtifactActions: (artifact, command) =>
        Effect.tryPromise({
          try: () => adapters.repository.listArtifactActions({
            ...command,
            artifactId: artifact.id,
            projectId: artifact.projectId,
          }),
          catch: (cause) => repositoryFailure("listArtifactActions", cause),
        }),
      findFolder: (projectId, folderId) =>
        Effect.tryPromise({
          try: () => adapters.library.findFolder(projectId, folderId),
          catch: (cause) => repositoryFailure("findFolder", cause),
        }),
      listArtifacts: (command) =>
        Effect.tryPromise({
          try: () => adapters.repository.listArtifacts(command),
          catch: (cause) => repositoryFailure("listArtifacts", cause),
        }),
      restoreVersion: (command) =>
        Effect.tryPromise({
          try: () => adapters.repository.restoreVersion(command),
          catch: classifyRestoreFailure,
        }),
      transferOwnership: (command) =>
        Effect.tryPromise({
          try: () => adapters.repository.transferOwnership(command),
          catch: classifyChangeAccessFailure,
        }),
    },
  };
  const documentLimits = adapters.documentLimits ?? defaultDocumentLimits;
  const runtimeDependencies: ArtifactRuntimeDependencies = {
    clock,
    ids: adapters.ids,
    limits: documentLimits,
    repository: {
      changeRuntime: (command) =>
        Effect.tryPromise({
          try: () => adapters.repository.changeRuntime(command),
          catch: classifyChangeRuntimeFailure,
        }),
      findConsent: (artifactId, principalId) =>
        Effect.tryPromise({
          try: () => adapters.documents.findConsent(artifactId, principalId),
          catch: (cause) => repositoryFailure("findArtifactConsent", cause),
        }),
      findDocumentUsage: (artifactId) =>
        Effect.tryPromise({
          try: () => adapters.documents.findDocumentUsage(artifactId),
          catch: (cause) =>
            repositoryFailure("findArtifactDocumentUsage", cause),
        }),
      findRuntime: (projectId, artifactId) =>
        Effect.tryPromise({
          try: () => adapters.repository.findRuntime(projectId, artifactId),
          catch: (cause) => repositoryFailure("findArtifactRuntime", cause),
        }),
      recordConsent: (command) =>
        Effect.tryPromise({
          try: () => adapters.documents.recordConsent(command),
          catch: (cause) => repositoryFailure("recordArtifactConsent", cause),
        }),
    },
  };
  const commentDependencies: ArtifactCommentDependencies = {
    clock,
    ids: adapters.ids,
    installationId: adapters.installationId,
    repository: {
      clearThreads: (command) => commentEffect(
        "clearCommentThreads",
        () => adapters.repository.clearThreads(command),
      ),
      createReply: (command) => commentEffect(
        "createCommentReply",
        () => adapters.repository.createReply(command),
      ),
      createThread: (command) => commentEffect(
        "createCommentThread",
        () => adapters.repository.createThread(command),
      ),
      deleteReply: (command) => commentEffect(
        "deleteCommentReply",
        () => adapters.repository.deleteReply(command),
      ),
      deleteThread: (command) => commentEffect(
        "deleteCommentThread",
        () => adapters.repository.deleteThread(command),
      ),
      findThread: (artifact, threadId) => commentEffect(
        "findCommentThread",
        () => adapters.repository.findThread(
          artifact.projectId,
          artifact.id,
          threadId,
        ),
      ),
      listReplies: (threadId) => commentEffect(
        "listCommentReplies",
        () => adapters.repository.listReplies(threadId),
      ),
      listThreads: (artifact, command) => commentEffect(
        "listCommentThreads",
        () => adapters.repository.listThreads({
          ...command,
          artifactId: artifact.id,
          projectId: artifact.projectId,
        }),
      ),
      updateReply: (command) => commentEffect(
        "updateCommentReply",
        () => adapters.repository.updateReply(command),
      ),
      updateThread: (command) => commentEffect(
        "updateCommentThread",
        () => adapters.repository.updateThread(command),
      ),
      versionContainsPath: (projectId, versionId, path) => commentEffect(
        "versionContainsPath",
        () => adapters.repository.versionContainsPath(projectId, versionId, path),
      ),
    },
  };
  const dispatchStore = adapters.dispatches;
  const dispatchDependencies: AgentDispatchDependencies = {
    clock,
    ids: adapters.ids,
    installationId: adapters.installationId,
    repository: {
      assignMention: (command) => dispatchEffect(
        "assignCommentMention",
        () => dispatchStore.commentMentions.assign(command),
      ),
      cancelDispatch: (command) => dispatchEffect(
        "cancelAgentDispatch",
        () => dispatchStore.cancelDispatch(command),
      ),
      claimNextDispatch: (agentId, now, bumpHeartbeat, scope) => dispatchEffect(
        "claimAgentDispatch",
        () => dispatchStore.claimNextDispatch(agentId, now, bumpHeartbeat, scope),
      ),
      createDispatch: (command) => dispatchEffect(
        "createAgentDispatch",
        () => dispatchStore.createDispatch(command),
      ),
      disconnectAgent: (installationId, agentId) => dispatchEffect(
        "disconnectRegisteredAgent",
        () => dispatchStore.disconnectAgent(installationId, agentId),
      ),
      findAgent: (installationId, agentId) => dispatchEffect(
        "findRegisteredAgent",
        () => dispatchStore.findAgent(installationId, agentId),
      ),
      findDispatch: (installationId, dispatchId, now) => dispatchEffect(
        "findAgentDispatch",
        () => dispatchStore.findDispatch(installationId, dispatchId, now),
      ),
      listAgents: (installationId, now) => dispatchEffect(
        "listRegisteredAgents",
        () => dispatchStore.listAgents(installationId, now),
      ),
      listDispatches: (command) => dispatchEffect(
        "listAgentDispatches",
        () => dispatchStore.listDispatches(command),
      ),
      listWaitingMentions: (filter) => dispatchEffect(
        "listCommentMentions",
        () => dispatchStore.commentMentions.listWaiting(filter),
      ),
      markDelivered: (command) => dispatchEffect(
        "markAgentDispatchDelivered",
        () => dispatchStore.markDelivered(command),
      ),
      markFailed: (command) => dispatchEffect(
        "markAgentDispatchFailed",
        () => dispatchStore.markFailed(command),
      ),
      observeAddressed: (dispatchId, now) => dispatchEffect(
        "observeAgentDispatchAddressed",
        () => dispatchStore.observeAddressed(dispatchId, now),
      ),
      recordActivity: (command) => dispatchEffect(
        "recordAgentActivity",
        () => dispatchStore.recordActivity(command),
      ),
      registerAgent: (command) => dispatchEffect(
        "registerAgent",
        () => dispatchStore.registerAgent(command),
      ),
    },
  };
  const publicLinkAdministrationRepository: PublicLinkAdministrationRepository = {
    listPublicLinks: (command) =>
      Effect.tryPromise({
        try: () => adapters.repository.listPublicLinks(command),
        catch: (cause) => repositoryFailure("listPublicLinks", cause),
      }),
    blockPublicLink: (command) =>
      Effect.tryPromise({
        try: () => adapters.repository.publicLinkBlocks.block(command),
        catch: (cause) => repositoryFailure("blockPublicLink", cause),
      }),
    listBlocks: (query) =>
      Effect.tryPromise({
        try: () => adapters.repository.publicLinkBlocks.list(query),
        catch: (cause) => repositoryFailure("listBlockedPublicLinks", cause),
      }),
    unblockPublicLink: (command) =>
      Effect.tryPromise({
        try: () => adapters.repository.publicLinkBlocks.unblock(command),
        catch: (cause) => repositoryFailure("unblockPublicLink", cause),
      }),
  };
  const comparisonDependencies: CompareArtifactDependencies = {
    blobs: {
      readBytes: (entry) =>
        Effect.tryPromise({
          try: () => readBlobBytes(adapters.blobs, entry),
          catch: (cause) =>
            new BlobStorageFailure({cause, operation: "open"}),
        }),
    },
  };

  const contentDependencies: ContentAccessDependencies = {
    clock,
    repository: {
      createContentBootstrap: (command) =>
        Effect.tryPromise({
          try: () => adapters.repository.createContentBootstrap(command),
          catch: (cause) => repositoryFailure("createContentBootstrap", cause),
        }),
      exchangeContentBootstrap: (command) =>
        Effect.tryPromise({
          try: () => adapters.repository.exchangeContentBootstrap(command),
          catch: (cause) => repositoryFailure("exchangeContentBootstrap", cause),
        }),
      createPreviewLease: (command) =>
        Effect.tryPromise({
          try: () => adapters.repository.createPreviewLease(command),
          catch: (cause) => repositoryFailure("createPreviewLease", cause),
        }),
      findContentSession: (tokenDigest, contentToken, requestTime) =>
        Effect.tryPromise({
          try: () =>
            adapters.repository.findContentSession(
              tokenDigest,
              contentToken,
              requestTime,
            ),
          catch: (cause) => repositoryFailure("findContentSession", cause),
        }),
      findPreviewLease: (tokenDigest, requestTime) =>
        Effect.tryPromise({
          try: () => adapters.repository.findPreviewLease(tokenDigest, requestTime),
          catch: (cause) => repositoryFailure("findPreviewLease", cause),
        }),
      findRuntime: (projectId, artifactId) =>
        Effect.tryPromise({
          try: () => adapters.repository.findRuntime(projectId, artifactId),
          catch: (cause) => repositoryFailure("findArtifactRuntime", cause),
        }),
      findVersionContent: (contentToken, requestedPath, fallback) =>
        Effect.tryPromise({
          try: () =>
            adapters.repository.findVersionContent(
              contentToken,
              requestedPath,
              fallback,
            ),
          catch: (cause) => repositoryFailure("findVersionContent", cause),
        }),
    },
    secrets: {
      digest: (token) =>
        createHash("sha256").update(Redacted.value(token)).digest("hex"),
      issue: () => {
        const raw = randomBase64Url(32);
        return {
          digest: createHash("sha256").update(raw).digest("hex"),
          token: Redacted.make(raw, {label: "content-session-token"}),
        };
      },
    },
  };

  const localPrincipal: Principal = {
    authorizedByPrincipalId: null,
    capabilities: [
      principalCapabilities.connectAgents,
      principalCapabilities.createArtifact,
      principalCapabilities.issueContentSession,
      principalCapabilities.manageAnyArtifact,
      principalCapabilities.manageProjects,
      principalCapabilities.publishAnyArtifact,
      principalCapabilities.readArtifacts,
      principalCapabilities.writeArtifactData,
      principalCapabilities.writeComments,
    ],
    displayName: "Local",
    id: localApiTokenPrincipalId,
    installationId: adapters.installationId,
    kind: principalKinds.service,
    membershipRole: membershipRoles.member,
  };
  const identityRepository = adapters.identityRepository;
  const identityDependencies: InstallationAccessDependencies = {
    bootstrapAdministratorEmail: adapters.bootstrapAdministratorEmail,
    clock: adapters.clock,
    groupRolePolicy: adapters.groupRolePolicy ?? null,
    ids: {
      apiKeyId: () => `key_${randomUUID()}`,
      memberId: () => `member_${randomUUID()}`,
      sessionId: () => `session_${randomUUID()}`,
    },
    installationId: adapters.installationId,
    localBootstrapCredential: adapters.localBootstrapCredential,
    localLoginAttemptLifetimeMilliseconds: 60 * 1_000,
    protectBootstrapAdministrator: adapters.protectBootstrapAdministrator,
    repository: {
      activateMember: (installationId, memberId, updatedAt, mayChangeOwners) =>
        identityEffectWithConflictOrNotFound(
          "activateMember",
          () => identityRepository.activateMember(
            installationId,
            memberId,
            updatedAt,
            mayChangeOwners,
          ),
        ),
      admitMember: (command) => identityEffectWithConflict(
        "admitMember",
        () => identityRepository.admitMember(command),
      ),
      bindExternalIdentity: (command) => identityEffectWithConflict(
        "bindExternalIdentity",
        () => identityRepository.bindExternalIdentity(command),
      ),
      createApiKey: (key) => identityEffect(
        "createApiKey",
        () => identityRepository.createApiKey(key),
      ),
      createApplicationSession: (command) => identityEffect(
        "createApplicationSession",
        () => identityRepository.createApplicationSession(command),
      ),
      consumeLoginAttempt: (stateDigest, provider, consumedAt) =>
        loginAttemptEffect(
          "consumeLoginAttempt",
          () => identityRepository.consumeLoginAttempt(
            stateDigest,
            provider,
            consumedAt,
          ),
        ),
      createLoginAttempt: (attempt) => identityEffect(
        "createLoginAttempt",
        () => identityRepository.createLoginAttempt(attempt),
      ),
      deactivateMember: (installationId, memberId, updatedAt, mayChangeOwners) =>
        identityEffectWithConflictOrNotFound(
          "deactivateMember",
          () => identityRepository.deactivateMember(
            installationId,
            memberId,
            updatedAt,
            mayChangeOwners,
          ),
        ),
      updateMemberDisplayName: (installationId, memberId, displayName, updatedAt) =>
        identityEffectWithNotFound(
          "updateMemberDisplayName",
          () => identityRepository.updateMemberDisplayName(
            installationId,
            memberId,
            displayName,
            updatedAt,
          ),
        ),
      updateMemberRole: (installationId, memberId, role, updatedAt, mayChangeOwners) =>
        identityEffectWithConflictOrNotFound(
          "updateMemberRole",
          () => identityRepository.updateMemberRole(
            installationId,
            memberId,
            role,
            updatedAt,
            mayChangeOwners,
          ),
        ),
      findActiveMemberByEmail: (installationId, email) => identityEffect(
        "findActiveMemberByEmail",
        () => identityRepository.findActiveMemberByEmail(installationId, email),
      ),
      findMemberByEmail: (installationId, email) => identityEffect(
        "findMemberByEmail",
        () => identityRepository.findMemberByEmail(installationId, email),
      ),
      findMemberByExternalIdentity: (installationId, provider, subject) => identityEffect(
        "findMemberByExternalIdentity",
        () => identityRepository.findMemberByExternalIdentity(installationId, provider, subject),
      ),
      findActiveMemberByExternalIdentity: (
        installationId,
        provider,
        subject,
      ) => identityEffect(
        "findActiveMemberByExternalIdentity",
        () => identityRepository.findActiveMemberByExternalIdentity(
          installationId,
          provider,
          subject,
        ),
      ),
      findMember: (installationId, memberId) => identityEffect(
        "findMember",
        () => identityRepository.findMember(installationId, memberId),
      ),
      findApiKey: (installationId, keyId) => identityEffect(
        "findApiKey",
        () => identityRepository.findApiKey(installationId, keyId),
      ),
      findApplicationSession: (installationId, tokenDigest, requestTime) =>
        identityEffect(
          "findApplicationSession",
          () => identityRepository.findApplicationSession(
            installationId,
            tokenDigest,
            requestTime,
          ),
        ),
      hasMembers: (installationId) => identityEffect(
        "hasMembers",
        () => identityRepository.hasMembers(installationId),
      ),
      listApiKeys: (installationId) => identityEffect(
        "listApiKeys",
        () => identityRepository.listApiKeys(installationId),
      ),
      listMembers: (installationId) => identityEffect(
        "listMembers",
        () => identityRepository.listMembers(installationId),
      ),
      listSignedInMemberIds: (installationId) => identityEffect(
        "listSignedInMemberIds",
        () => identityRepository.listSignedInMemberIds(installationId),
      ),
      revokeApiKey: (installationId, keyId, revokedAt) => identityEffectWithNotFound(
        "revokeApiKey",
        () => identityRepository.revokeApiKey(installationId, keyId, revokedAt),
      ),
      revokeApplicationSession: (installationId, tokenDigest, revokedAt) =>
        identityEffect(
          "revokeApplicationSession",
          () => identityRepository.revokeApplicationSession(
            installationId,
            tokenDigest,
            revokedAt,
          ),
        ),
      rotateApiKey: (installationId, previousKeyId, replacement, revokedAt) =>
        identityEffectWithConflictOrNotFound(
          "rotateApiKey",
          () => identityRepository.rotateApiKey(
            installationId,
            previousKeyId,
            replacement,
            revokedAt,
          ),
        ),
    },
    secrets: {
      digest: digestIdentitySecret,
      issue: () => randomBase64Url(32),
    },
    sessionLifetimeMilliseconds: adapters.sessionLifetimeMilliseconds ??
      sessionLifetimeMillisecondsFromHours(defaultSessionLifetimeHours),
  };
  if (adapters.externalIdentityAdmissionPolicy !== undefined) {
    Object.assign(identityDependencies, {externalIdentityAdmissionPolicy: adapters.externalIdentityAdmissionPolicy});
  }
  const identityLayer = InstallationAccessService.layer(identityDependencies);
  const authenticationLayer = Layer.effect(
    AuthenticationService,
    InstallationAccessService.use((installationAccess) => {
      const authenticateBearerWith = (
        externalVerifier: BearerCredentialVerifier | null,
      ): BearerCredentialVerifier["verify"] => (credential) => {
        const raw = Redacted.value(credential);
        if (
          adapters.apiToken !== null
          && credentialsEqual(raw, Redacted.value(adapters.apiToken))
        ) {
          return Effect.succeed(localPrincipal);
        }
        if (raw.startsWith("as_key_")) {
          return installationAccess.authenticateManagedApiKey(credential);
        }
        if (externalVerifier !== null) return externalVerifier.verify(credential);
        return Effect.fail(new AuthenticationRequired({
          message: "A valid Artifact Server API key is required.",
        }));
      };
      const authenticateMcpBearer = Effect.fn(
        "AuthenticationService.authenticateMcpBearer",
      )(function*(credential: Redacted.Redacted) {
        const raw = Redacted.value(credential);
        if (
          adapters.apiToken !== null
          && credentialsEqual(raw, Redacted.value(adapters.apiToken))
        ) {
          return {
            clientId: localPrincipal.id,
            expiresAt: Math.floor(adapters.clock.now().getTime() / 1_000) + 60,
            principal: localPrincipal,
            scopes: ["mcp"],
          };
        }
        if (raw.startsWith("as_key_")) {
          return {
            clientId: "artifact-server-managed-api-key",
            expiresAt: Math.floor(adapters.clock.now().getTime() / 1_000) + 60,
            principal: yield* installationAccess.authenticateManagedApiKey(credential),
            scopes: ["mcp"],
          };
        }
        if (adapters.externalMcpBearerVerifier !== null) {
          return {
            clientId: "external-bearer",
            expiresAt: Math.floor(adapters.clock.now().getTime() / 1_000) + 60,
            principal: yield* adapters.externalMcpBearerVerifier.verify(credential),
            scopes: ["mcp"],
          };
        }
        const verifier = adapters.externalMcpOAuthVerifier;
        if (verifier === null) {
          return yield* Effect.fail(new AuthenticationRequired({
            message: "A valid Artifact Server MCP credential is required.",
          }));
        }
        const verified = yield* verifier.verify(credential);
        // Under an issuer group policy this answers null, so every token's
        // groups are evaluated again and a removed group takes effect at once.
        let principal = yield* installationAccess.authenticateExternalSubject(
          verified.provider,
          verified.subject,
        );
        if (principal === null) {
          const identity = yield* verifier.resolveIdentity(verified, credential);
          principal = yield* installationAccess.authenticateExternalIdentity(identity);
        }
        return {
          clientId: verified.clientId ?? verified.subject,
          expiresAt: verified.expiresAt,
          principal,
          // The exact resource-bound audience grants access to this MCP
          // endpoint. WorkOS does not issue a separate product scope.
          scopes: ["mcp"],
        };
      });
      const authenticateApiBearer = authenticateBearerWith(
        adapters.externalApiBearerVerifier,
      );
      /** Report each accepted credential, so its person has their own limit. */
      const accepted = <Result extends {readonly principal: Principal}, Failure>(
        credential: Redacted.Redacted,
        check: Effect.Effect<Result, Failure>,
      ) =>
        Effect.tap(check, ({principal}) => Effect.sync(() =>
          adapters.credentialAccepted?.(Redacted.value(credential), principal.id)
        ));
      return Effect.succeed(AuthenticationService.of({
        authenticateApiBearer: (credential) =>
          accepted(
            credential,
            Effect.map(authenticateApiBearer(credential), (principal) => ({principal})),
          ).pipe(Effect.map(({principal}) => principal)),
        authenticateApplicationSession: (credential) =>
          accepted(credential, installationAccess.authenticateSession(credential)),
        authenticateMcpBearer: (credential) =>
          accepted(credential, authenticateMcpBearer(credential)),
      }));
    }),
  ).pipe(Layer.provideMerge(identityLayer));
  const interactiveLoginLayer = InteractiveLoginService.layer({
    attemptLifetimeMilliseconds: 10 * 60 * 1_000,
    clock: adapters.clock,
    provider: adapters.interactiveIdentityProvider,
    repository: {
      consume: (stateDigest, provider, consumedAt) =>
        loginAttemptEffect(
          "consumeLoginAttempt",
          () => identityRepository.consumeLoginAttempt(
            stateDigest,
            provider,
            consumedAt,
          ),
        ),
      create: (attempt) => identityEffect(
        "createLoginAttempt",
        () => identityRepository.createLoginAttempt(attempt),
      ),
    },
  }).pipe(Layer.provideMerge(identityLayer));
  const authorizationLayer = AuthorizationService.layer({
    installationId: adapters.installationId,
  });
  // Every service that reads artifacts receives them only through this gate.
  const policyLayer = Layer.mergeAll(
    authorizationLayer,
    ArtifactVisibilityService.layer(visibilityDependencies),
  );
  const projectLayer = ProjectManagementService.layer(projectDependencies).pipe(
    Layer.provideMerge(policyLayer),
  );
  const projectAccessLayer = createProjectAccessLayer({
    clock: adapters.clock,
    identityRepository,
    installationId: adapters.installationId,
    projectAccess: adapters.repository.projectAccess,
  }).pipe(Layer.provideMerge(projectLayer));
  const projectGitHistoryLayer = ProjectGitHistoryService.layer(
    projectGitHistoryDependencies,
  ).pipe(Layer.provideMerge(Layer.mergeAll(policyLayer, projectLayer)));
  const gitHistoryAccessLayer = GitHistoryAccessService.layer(
    gitHistoryAccessDependencies,
  ).pipe(Layer.provideMerge(Layer.mergeAll(policyLayer, projectLayer)));

  const publishLayer = PublishArtifactService.layer(publishDependencies).pipe(
    Layer.provideMerge(policyLayer),
  );
  const stagedLayer = StagedUploadService.layer(stagedDependencies).pipe(
    Layer.provideMerge(Layer.mergeAll(publishLayer, projectLayer)),
  );
  const cleanupLayer = ExpiredStagingCleanupService.layer({
    clock,
    concurrency: adapters.stagingCleanupPolicy?.concurrency ??
      defaultStagingCleanupPolicy.concurrency,
    repository: stagedDependencies.uploads,
    settleDelayMilliseconds:
      adapters.stagingCleanupPolicy?.settleDelayMilliseconds ??
        defaultStagingCleanupPolicy.settleDelayMilliseconds,
    storage: stagedDependencies.staging,
  });
  const {deletedData} = adapters.repository;
  const removalStep = <A>(run: () => Promise<A>) => Effect.tryPromise({
    try: run,
    catch: (cause) => repositoryFailure("removeDeletedData", cause),
  });
  const removalLayer = DeletedDataRemovalService.layer({
    blobs: {
      remove: (fingerprint) => Effect.tryPromise({
        try: () => adapters.blobs.remove(fingerprint),
        catch: (cause) => new BlobStorageFailure({cause, operation: "remove"}),
      }),
    },
    clock,
    concurrency: adapters.stagingCleanupPolicy?.concurrency ??
      defaultStagingCleanupPolicy.concurrency,
    repository: {
      claimBlobs: (command) => removalStep(() => deletedData.claimBlobs(command)),
      finishBlobRemoval: (...values) =>
        removalStep(() => deletedData.finishBlobRemoval(...values)),
      forgetRemovedBlobs: (before) =>
        removalStep(() => deletedData.forgetRemovedBlobs(before)),
      listDeletedArtifacts: (...values) =>
        removalStep(() => deletedData.listDeletedArtifacts(...values)),
      removeArtifact: (artifactId) =>
        removalStep(() => deletedData.removeArtifact(artifactId)),
    },
    retentionDays: adapters.stagingCleanupPolicy === undefined
      ? defaultStagingCleanupPolicy.deletedDataRetentionDays
      : adapters.stagingCleanupPolicy.deletedDataRetentionDays,
  });
  const contentLayer = ContentAccessService.layer(contentDependencies).pipe(
    Layer.provideMerge(Layer.mergeAll(policyLayer, projectLayer)),
  );
  const managementLayer = ArtifactManagementService.layer(
    managementDependencies,
  ).pipe(
    Layer.provideMerge(
      Layer.mergeAll(policyLayer, identityLayer, projectLayer),
    ),
  );
  const runtimeLayer = ArtifactRuntimeService.layer(runtimeDependencies).pipe(
    Layer.provideMerge(Layer.mergeAll(policyLayer, projectLayer)),
  );
  const dataLayer = createArtifactDataLayer({
    clock: adapters.clock,
    documents: adapters.documents,
    ids: adapters.ids,
    limits: documentLimits,
    runtimes: adapters.repository,
  }).pipe(
    Layer.provideMerge(Layer.mergeAll(policyLayer, projectLayer)),
  );
  const capabilityLayer = createPageCapabilityLayer({
    documents: adapters.documents,
    files: adapters.files,
    fileSupport: {
      blobs: {
        put: (write) => publishDependencies.blobs.put(write),
        readRange: readStoredRange,
      },
      clock,
      ids: adapters.ids,
      limits: documentLimits,
      secrets: stagedDependencies.secrets,
      storage,
    },
    identityRepository: adapters.identityRepository,
    installationId: adapters.installationId,
    presence: adapters.presence,
    runtimes: adapters.repository,
  }).pipe(
    Layer.provideMerge(Layer.mergeAll(policyLayer, projectLayer)),
  );
  const linked = adapters.linked;
  const linkedLayer = linked === undefined
    ? disabledLinkedArtifactLayer
    : LinkedArtifactService.layer({
      bindings: {
        commitCapturedVersion: (command) =>
          Effect.tryPromise({
            try: () => linked.bindings.commitCapturedVersion(command),
            catch: classifyCapturedCommitFailure,
          }),
        commitLinkedArtifact: (command) =>
          Effect.tryPromise({
            try: () => linked.bindings.commitLinkedArtifact(command),
            catch: classifyLinkedCommitFailure,
          }),
        findSourceBinding: (artifact) =>
          Effect.tryPromise({
            try: () => linked.bindings.findSourceBinding(
              artifact.projectId,
              artifact.id,
            ),
            catch: (cause) => repositoryFailure("linkedSource", cause),
          }),
        recordSourceFreshness: (command) =>
          Effect.tryPromise({
            try: () => linked.bindings.recordSourceFreshness(command),
            catch: (cause) => repositoryFailure("linkedSource", cause),
          }),
        relinkSource: (command) =>
          Effect.tryPromise({
            try: () => linked.bindings.relinkSource(command),
            catch: classifyRelinkFailure,
          }),
      },
      blobs: publishDependencies.blobs,
      clock,
      configuration: linked.configuration,
      engine: linked.engine,
      ids: adapters.ids,
      liveSessions: {
        createContentBootstrap: (command) =>
          contentDependencies.repository.createContentBootstrap(command),
        findContentSession: (tokenDigest, contentToken, requestTime) =>
          contentDependencies.repository.findContentSession(
            tokenDigest,
            contentToken,
            requestTime,
          ),
      },
      publication: {
        assertPublicationSourceReady: (source, manifestDigest, commitTime) =>
          publishDependencies.repository.assertPublicationSourceReady(
            source,
            manifestDigest,
            commitTime,
          ),
      },
      secrets: contentDependencies.secrets,
    }).pipe(
      Layer.provideMerge(
        Layer.mergeAll(policyLayer, projectLayer, stagedLayer),
      ),
    );
  const dispatchLayer = AgentDispatchService.layer(dispatchDependencies).pipe(
    Layer.provideMerge(Layer.mergeAll(policyLayer, projectLayer)),
  );
  const mentionLayer = createCommentMentionLayer(adapters).pipe(
    Layer.provideMerge(dispatchLayer),
  );
  const commentLayer = ArtifactCommentService.layer(commentDependencies).pipe(
    Layer.provideMerge(Layer.mergeAll(mentionLayer, linkedLayer)),
  );
  const publicLinkAdministrationLayer = PublicLinkAdministrationService.layer(
    {clock, repository: publicLinkAdministrationRepository},
  ).pipe(
    Layer.provideMerge(Layer.mergeAll(policyLayer, managementLayer)),
  );
  const comparisonLayer = CompareArtifactService.layer(
    comparisonDependencies,
  ).pipe(Layer.provideMerge(Layer.mergeAll(policyLayer, projectLayer)));
  const libraryLayer = createArtifactLibraryLayer({
    clock: adapters.clock,
    ids: adapters.ids,
    library: adapters.library,
  }).pipe(
    Layer.provideMerge(Layer.mergeAll(policyLayer, projectLayer)),
  );
  const fileLayer = ArtifactFileService.layer({
    blobs: {readRange: readStoredRange},
  }).pipe(
    Layer.provideMerge(Layer.mergeAll(policyLayer, projectLayer, publishLayer)),
  );
  const commentWatchLayer = createCommentWatchLayer(adapters).pipe(
    Layer.provideMerge(Layer.mergeAll(policyLayer, projectLayer)),
  );
  const templateLayer = createArtifactTemplateLayer({
    clock: adapters.clock,
    findRuntime: (projectId, artifactId) =>
      adapters.repository.findRuntime(projectId, artifactId),
    templates: adapters.library,
  }).pipe(
    Layer.provideMerge(Layer.mergeAll(policyLayer, projectLayer, publishLayer)),
  );
  const textLayer = ArtifactTextService.layer({
    blobs: comparisonDependencies.blobs,
  }).pipe(
    Layer.provideMerge(Layer.mergeAll(policyLayer, projectLayer, publishLayer)),
  );
  const pagePublicationLayer = PagePublicationService.layer.pipe(
    Layer.provideMerge(Layer.mergeAll(capabilityLayer, textLayer)),
  );
  const pageMessageLayer = PageMessageService.layer.pipe(
    Layer.provideMerge(Layer.mergeAll(capabilityLayer, dispatchLayer)),
  );
  const pageQuestionLayer = createPageQuestionLayer(adapters).pipe(
    Layer.provideMerge(Layer.mergeAll(capabilityLayer, dispatchLayer)),
  );
  const appearanceLayer = createAppearanceLayer({
    clock: adapters.clock,
    appearance: adapters.library,
  }).pipe(Layer.provideMerge(policyLayer));
  const designSystemLayer = createDesignSystemLayer({
    clock: adapters.clock,
    designSystems: adapters.library,
  }).pipe(Layer.provideMerge(Layer.mergeAll(policyLayer, projectLayer)));
  const pageReportLayer = createPageReportLayer({
    clock: adapters.clock,
    reports: adapters.library,
  }).pipe(Layer.provideMerge(Layer.mergeAll(policyLayer, projectLayer)));
  const aiConnectionLayer = createAiConnectionLayer({
    bootstrapAdministratorEmail: adapters.bootstrapAdministratorEmail,
    clock: adapters.clock,
    connections: adapters.library,
    identityRepository: adapters.identityRepository,
    installationId: adapters.installationId,
  });
  const statisticsLayer = createArtifactStatisticsLayer({
    bootstrapAdministratorEmail: adapters.bootstrapAdministratorEmail,
    clock: adapters.clock,
    identityRepository: adapters.identityRepository,
    installationId: adapters.installationId,
    statistics: adapters.library,
  }).pipe(Layer.provideMerge(Layer.mergeAll(policyLayer, projectLayer)));
  const generatorLayer = createGeneratorLayer({
    blobs: {
      put: (write) => publishDependencies.blobs.put(write),
      readRange: readStoredRange,
    },
    clock: adapters.clock,
    generators: adapters.library,
    space: storage,
    staging: stagedDependencies.staging,
    uploads: stagedDependencies.uploads,
  }).pipe(Layer.provideMerge(Layer.mergeAll(policyLayer, projectLayer)));
  const projectFileLayer = ProjectFileService.layer({
    readRange: readStoredRange,
  }).pipe(Layer.provideMerge(capabilityLayer));
  return Layer.mergeAll(
    authenticationLayer,
    capabilityLayer,
    commentLayer,
    commentWatchLayer,
    mentionLayer,
    dataLayer,
    dispatchLayer,
    fileLayer,
    libraryLayer,
    identityLayer,
    interactiveLoginLayer,
    stagedLayer,
    contentLayer,
    cleanupLayer,
    removalLayer,
    linkedLayer,
    managementLayer,
    runtimeLayer,
    publicLinkAdministrationLayer,
    comparisonLayer,
    gitHistoryAccessLayer,
    pageMessageLayer,
    pagePublicationLayer,
    pageQuestionLayer,
    aiConnectionLayer,
    appearanceLayer,
    designSystemLayer,
    generatorLayer,
    statisticsLayer,
    pageReportLayer,
    projectFileLayer,
    projectAccessLayer,
    projectGitHistoryLayer,
    projectLayer,
    templateLayer,
    textLayer,
  );
}

/** Backward-compatible local composition name. */
export const createLocalApplicationLayer = createApplicationLayer;

function combineAbortSignals(
  fiberSignal: AbortSignal,
  deadlineSignal: AbortSignal | undefined,
): AbortSignal {
  return deadlineSignal === undefined
    ? fiberSignal
    : AbortSignal.any([fiberSignal, deadlineSignal]);
}

function identityEffect<A>(
  operation: IdentityRepositoryFailure["operation"],
  run: () => Promise<A>,
): Effect.Effect<A, IdentityRepositoryFailure> {
  return Effect.tryPromise({
    try: run,
    catch: (cause) => new IdentityRepositoryFailure({cause, operation}),
  });
}

function identityEffectWithConflict<A>(
  operation: IdentityRepositoryFailure["operation"],
  run: () => Promise<A>,
): Effect.Effect<A, IdentityConflict | IdentityRepositoryFailure> {
  return Effect.tryPromise({
    try: run,
    catch: (cause) => cause instanceof IdentityConflict
      ? cause
      : new IdentityRepositoryFailure({cause, operation}),
  });
}

function identityEffectWithNotFound<A>(
  operation: IdentityRepositoryFailure["operation"],
  run: () => Promise<A>,
): Effect.Effect<A, IdentityNotFound | IdentityRepositoryFailure> {
  return Effect.tryPromise({
    try: run,
    catch: (cause) => cause instanceof IdentityNotFound
      ? cause
      : new IdentityRepositoryFailure({cause, operation}),
  });
}

function identityEffectWithConflictOrNotFound<A>(
  operation: IdentityRepositoryFailure["operation"],
  run: () => Promise<A>,
): Effect.Effect<
  A,
  IdentityConflict | IdentityNotFound | IdentityRepositoryFailure
> {
  return Effect.tryPromise({
    try: run,
    catch: (cause) =>
      cause instanceof IdentityConflict || cause instanceof IdentityNotFound
        ? cause
        : new IdentityRepositoryFailure({cause, operation}),
  });
}

function loginAttemptEffect<A>(
  operation: IdentityRepositoryFailure["operation"],
  run: () => Promise<A>,
): Effect.Effect<A, LoginAttemptRejected | IdentityRepositoryFailure> {
  return Effect.tryPromise({
    try: run,
    catch: (cause) => cause instanceof LoginAttemptRejected
      ? cause
      : new IdentityRepositoryFailure({cause, operation}),
  });
}

async function readBlobBytes(
  blobs: BlobStore,
  entry: ManifestEntry,
): Promise<Uint8Array> {
  const opened = await blobs.open(entry.sha256);
  if (opened.size !== entry.size) {
    await opened.body.cancel();
    throw new Error(
      `Stored blob ${entry.sha256} is ${opened.size} bytes but its manifest records ${entry.size}.`,
    );
  }
  const bytes = new Uint8Array(await new Response(opened.body).arrayBuffer());
  if (bytes.byteLength !== entry.size) {
    throw new Error(
      `Stored blob ${entry.sha256} yielded ${bytes.byteLength} bytes but its manifest records ${entry.size}.`,
    );
  }
  return bytes;
}

async function readBlobRange(
  blobs: BlobStore,
  entry: Pick<ManifestEntry, "sha256" | "size">,
  range: BlobByteRange,
): Promise<Uint8Array> {
  const opened = await blobs.openRange(entry.sha256, range);
  const expected = range.endInclusive - range.start + 1;
  const bytes = new Uint8Array(await new Response(opened.body).arrayBuffer());
  if (opened.size !== entry.size || bytes.byteLength !== expected) {
    throw new Error(
      `Stored blob ${entry.sha256} yielded ${bytes.byteLength} of ${expected} requested bytes.`,
    );
  }
  return bytes;
}

function credentialsEqual(actualToken: string, expectedToken: string): boolean {
  const actual = Buffer.from(actualToken);
  const expected = Buffer.from(expectedToken);
  return actual.byteLength === expected.byteLength &&
    timingSafeEqual(actual, expected);
}

function classifyLinkedCommitFailure(cause: unknown) {
  if (
    cause instanceof IdempotencyConflict || cause instanceof ProjectArchived
  ) return cause;
  return repositoryFailure("linkedSource", cause);
}

function classifyCapturedCommitFailure(cause: unknown) {
  if (
    cause instanceof ArtifactNotFound ||
    cause instanceof IdempotencyConflict ||
    cause instanceof ProjectArchived ||
    cause instanceof PublishConflict
  ) {
    return cause;
  }
  return repositoryFailure("linkedSource", cause);
}

function classifyRelinkFailure(cause: unknown) {
  if (
    cause instanceof ArtifactNotFound || cause instanceof IdempotencyConflict
  ) return cause;
  return repositoryFailure("linkedSource", cause);
}

function classifySourceReadinessFailure(cause: unknown) {
  if (
    cause instanceof UploadNotFound ||
    cause instanceof UploadClosed ||
    cause instanceof UploadExpired ||
    cause instanceof UploadIncomplete
  ) {
    return cause;
  }
  return repositoryFailure("assertPublicationSourceReady", cause);
}

function classifyCommitNewFailure(cause: unknown) {
  if (
    cause instanceof IdempotencyConflict || cause instanceof ProjectArchived
  ) return cause;
  if (
    cause instanceof UploadNotFound ||
    cause instanceof UploadClosed ||
    cause instanceof UploadExpired ||
    cause instanceof UploadIncomplete
  ) {
    return cause;
  }
  return repositoryFailure("commitNewArtifact", cause);
}

function classifyCommitVersionFailure(cause: unknown) {
  if (
    cause instanceof ArtifactNotFound ||
    cause instanceof IdempotencyConflict ||
    cause instanceof ProjectArchived ||
    cause instanceof PublishConflict
  ) {
    return cause;
  }
  if (
    cause instanceof UploadNotFound ||
    cause instanceof UploadClosed ||
    cause instanceof UploadExpired ||
    cause instanceof UploadIncomplete
  ) {
    return cause;
  }
  return repositoryFailure("commitVersion", cause);
}

function classifyChangeAccessFailure(cause: unknown):
  | ArtifactNotFound
  | ArtifactMutationConflict
  | IdempotencyConflict
  | ArtifactRepositoryFailure {
  if (
    cause instanceof ArtifactNotFound ||
    cause instanceof ArtifactMutationConflict ||
    cause instanceof IdempotencyConflict
  ) {
    return cause;
  }
  return repositoryFailure("changeAccessSetting", cause);
}

function classifyChangeReviewModeFailure(cause: unknown):
  | ArtifactNotFound
  | ArtifactMutationConflict
  | IdempotencyConflict
  | ArtifactRepositoryFailure {
  if (
    cause instanceof ArtifactNotFound ||
    cause instanceof ArtifactMutationConflict ||
    cause instanceof IdempotencyConflict
  ) {
    return cause;
  }
  return repositoryFailure("changeReviewMode", cause);
}

function classifyChangeRuntimeFailure(cause: unknown):
  | ArtifactNotFound
  | ArtifactMutationConflict
  | IdempotencyConflict
  | ArtifactRepositoryFailure {
  if (
    cause instanceof ArtifactNotFound ||
    cause instanceof ArtifactMutationConflict ||
    cause instanceof IdempotencyConflict
  ) {
    return cause;
  }
  return repositoryFailure("changeRuntime", cause);
}

function classifyChangeTagsFailure(cause: unknown):
  | ArtifactNotFound
  | ArtifactMutationConflict
  | IdempotencyConflict
  | ArtifactRepositoryFailure {
  if (
    cause instanceof ArtifactNotFound ||
    cause instanceof ArtifactMutationConflict ||
    cause instanceof IdempotencyConflict
  ) {
    return cause;
  }
  return repositoryFailure("changeTags", cause);
}

function classifyRestoreFailure(cause: unknown):
  | ArtifactNotFound
  | ArtifactMutationConflict
  | IdempotencyConflict
  | VersionNotFound
  | ArtifactRepositoryFailure {
  if (
    cause instanceof ArtifactNotFound ||
    cause instanceof ArtifactMutationConflict ||
    cause instanceof IdempotencyConflict ||
    cause instanceof VersionNotFound
  ) {
    return cause;
  }
  return repositoryFailure("restoreVersion", cause);
}

function classifyDeleteFailure(cause: unknown):
  | ArtifactNotFound
  | ArtifactMutationConflict
  | IdempotencyConflict
  | ArtifactRepositoryFailure {
  if (
    cause instanceof ArtifactNotFound ||
    cause instanceof ArtifactMutationConflict ||
    cause instanceof IdempotencyConflict
  ) {
    return cause;
  }
  return repositoryFailure("deleteArtifact", cause);
}

function dispatchEffect<A>(
  operation: ArtifactRepositoryFailure["operation"],
  run: () => Promise<A>,
): Effect.Effect<A, AgentDispatchRepositoryFailure> {
  return Effect.tryPromise({
    try: run,
    catch: (cause) => classifyDispatchFailure(operation, cause),
  });
}

function classifyDispatchFailure(
  operation: ArtifactRepositoryFailure["operation"],
  cause: unknown,
): AgentDispatchRepositoryFailure {
  if (
    cause instanceof AgentDispatchNotFound ||
    cause instanceof AgentNotFound ||
    cause instanceof DispatchStateConflict ||
    cause instanceof IdempotencyConflict ||
    cause instanceof InvalidDispatch
  ) {
    return cause;
  }
  return repositoryFailure(operation, cause);
}

function commentEffect<A>(
  operation: ArtifactRepositoryFailure["operation"],
  run: () => Promise<A>,
): Effect.Effect<A, CommentRepositoryFailure> {
  return Effect.tryPromise({
    try: run,
    catch: (cause) => classifyCommentFailure(operation, cause),
  });
}

function classifyCommentFailure(
  operation: ArtifactRepositoryFailure["operation"],
  cause: unknown,
): CommentRepositoryFailure {
  if (
    cause instanceof ArtifactNotFound ||
    cause instanceof CommentNotFound ||
    cause instanceof CommentResolved ||
    cause instanceof DispatchStateConflict ||
    cause instanceof IdempotencyConflict ||
    cause instanceof InvalidComment ||
    cause instanceof VersionNotFound
  ) {
    return cause;
  }
  return repositoryFailure(operation, cause);
}

function repositoryFailure(
  operation: ArtifactRepositoryFailure["operation"],
  cause: unknown,
): ArtifactRepositoryFailure {
  return new ArtifactRepositoryFailure({cause, operation});
}
