import type {ArtifactIcon} from "./artifact-icon.js";
import type {ArtifactPicture} from "./drawn-icon.js";
import type {PrincipalKind} from "./identity.js";
import type {PageQuestionRepository} from "./page-questions.js";
import type {DeletedDataRepository} from "./deleted-data.js";
import type {StorageUsageRepository} from "./service-limits.js";
import type {PublicLinkBlockRepository} from "./public-link-block.js";
import type {ProjectAccessRepository} from "./project-access.js";
import type {PageEvent, PresenceEntry, StoredPageEvent} from "./page-presence.js";
import type {StoredUploadedFile, UploadedFilePosition} from "./uploaded-files.js";
import type {TemplateSource} from "./artifact-template.js";
import type {CommentMentionRepository} from "./comment-mention.js";
import type {CommentWatchRepository} from "./comment-watch.js";
import type {
  CollectionReference,
  DocumentAddress,
  DocumentArea,
  DocumentConsent,
  DocumentLimits,
  CollectionUsage,
  DocumentUsage,
  DocumentWriteKey,
  StoredDocument,
  VisitorConsent,
} from "./artifact-data.js";
import type {
  ArtifactRuntime,
  ArtifactRuntimeChange,
  HashedRuntimeDeclaration,
} from "./artifact-runtime.js";
import type {
  AccessSetting,
  AgentDispatchCreation,
  AgentDispatchKind,
  AgentDispatchPage,
  AgentDispatchRecord,
  AgentDispatchState,
  ArtifactActionPage,
  ArtifactDeletion,
  ArtifactPage,
  ArtifactState,
  ArtifactVersion,
  ArtifactRecord,
  ReviewMode,
  CanonicalManifest,
  CommentAuthor,
  DispatchedThreadFilter,
  DispatchContent,
  CommentReplyCreation,
  CommentReplyRecord,
  CommentThreadCreation,
  CommentThreadDeletion,
  CommentThreadPage,
  CommentThreadRecord,
  CommentThreadState,
  ContentBootstrapRecord,
  ContentSessionRecord,
  AgentBeaconState,
  AgentCapabilities,
  CommentClearScope,
  CommentThreadClearing,
  PageCursor,
  PublishedVersion,
  ProjectRecord,
  RegisteredAgentKind,
  RegisteredAgentPresence,
  RegisteredAgentRecord,
  SourceBindingRecord,
  SourceFreshness,
  StagedUpload,
  VersionRecord,
  VersionContent,
} from "./model.js";

export interface StoredBlob {
  readonly sha256: string;
  readonly size: number;
}

export interface OpenedBlob extends StoredBlob {
  readonly body: ReadableStream<Uint8Array>;
}

/** One inclusive byte range inside a stored blob. */
export interface BlobByteRange {
  readonly endInclusive: number;
  readonly start: number;
}

/** A ranged blob read whose size remains the complete stored-object size. */
export interface OpenedBlobRange extends StoredBlob {
  readonly body: ReadableStream<Uint8Array>;
  readonly range: BlobByteRange;
}

export interface BlobWrite extends StoredBlob {
  readonly body: ReadableStream<Uint8Array>;
  readonly signal?: AbortSignal;
}

export interface BlobStore {
  inspect(sha256: string): Promise<StoredBlob>;
  open(sha256: string): Promise<OpenedBlob>;
  openRange(sha256: string, range: BlobByteRange): Promise<OpenedBlobRange>;
  put(write: BlobWrite): Promise<StoredBlob>;
  /** Remove the bytes. The answer is the same if the store does not have them. */
  remove(sha256: string): Promise<void>;
}

export interface StagedFileWrite extends BlobWrite {
  readonly storageToken: string;
  readonly uploadId: string;
}

export interface OpenedStagedFile {
  readonly body: ReadableStream<Uint8Array>;
  readonly size: number;
}

export interface StagingStore {
  open(uploadId: string, storageToken: string): Promise<OpenedStagedFile>;
  put(write: StagedFileWrite): Promise<StoredBlob>;
  remove(uploadId: string, storageToken: string): Promise<void>;
}

/** Exact staging objects selected from one expired, uncommitted upload. */
export interface ExpiredStagedUpload {
  readonly files: readonly {readonly storageToken: string}[];
  readonly id: string;
}

/** Files that a client sent to one principal-bound staged upload. */
export interface StagedPublicationSource {
  readonly kind: "staged_upload";
  /**
   * The digest of the files that the upload declares, if the new version also
   * keeps files of the version before it. Otherwise, the two manifests are equal.
   */
  readonly manifestDigest?: string;
  readonly principalId: string;
  readonly projectId: string;
  readonly uploadId: string;
}

/**
 * Files that the server itself put in the immutable blob store before the
 * commit. No staged upload exists, so the commit checks and closes none.
 */
export interface StoredPublicationSource {
  readonly kind: "stored_files";
}

/** Files that a page sent and the server put in the immutable blob store. */
export interface PagePublicationSource {
  readonly kind: "page";
}

/** Where the files of a new version come from. */
export type PublicationSource =
  | PagePublicationSource
  | StagedPublicationSource
  | StoredPublicationSource;

export interface CommitNewArtifact {
  readonly reviewMode?: ReviewMode;
  /** The declaration that the artifact starts with, or null. */
  readonly runtime?: HashedRuntimeDeclaration | null;
  readonly accessSetting: AccessSetting;
  readonly artifactId: string;
  /** The icon chosen for the artifact, which goes before the icon of its page. */
  readonly chosenIcon?: ArtifactPicture | null;
  readonly contentToken: string;
  readonly createdAt: string;
  /** The description that the entry page declares, or null. */
  readonly description?: string | null;
  /** The icon that the entry page declares, or null. */
  readonly icon?: ArtifactIcon | null;
  readonly idempotencyKey: string;
  readonly inputDigest: string;
  readonly manifest: CanonicalManifest;
  readonly name: string;
  readonly principalId: string;
  readonly projectId: string;
  readonly authorizedByPrincipalId: string | null;
  readonly source: PublicationSource;
  readonly tags: readonly string[];
  /** The template that the artifact starts from, if there is one. */
  readonly template?: TemplateSource | undefined;
  readonly versionId: string;
}

export interface CommitArtifactVersion {
  readonly artifactId: string;
  /** A new icon for the artifact, which goes before the icon of its page. Null keeps the present one. */
  readonly chosenIcon?: ArtifactPicture | null;
  readonly contentToken: string;
  readonly createdAt: string;
  /** The description that the entry page declares, or null. */
  readonly description?: string | null;
  /** The icon that the entry page declares, or null. */
  readonly icon?: ArtifactIcon | null;
  readonly expectedCurrentVersionId: string;
  readonly idempotencyKey: string;
  readonly inputDigest: string;
  readonly manifest: CanonicalManifest;
  readonly principalId: string;
  readonly projectId: string;
  readonly authorizedByPrincipalId: string | null;
  readonly source: PublicationSource;
  readonly versionId: string;
}

/** Values used to atomically restore one existing saved version. */
export interface RestoreArtifactVersion {
  readonly artifactId: string;
  readonly authorizedByPrincipalId: string | null;
  readonly createdAt: string;
  readonly expectedCurrentVersionId: string;
  readonly idempotencyKey: string;
  readonly inputDigest: string;
  readonly principalId: string;
  readonly projectId: string;
  readonly versionId: string;
}

/** Values used to atomically change one artifact's read setting. */
export interface ChangeArtifactAccessSetting {
  readonly accessSetting: AccessSetting;
  /** Compare inside the write transaction, after checking for an idempotent replay. */
  readonly expectedAccessSetting: AccessSetting;
  readonly artifactId: string;
  readonly authorizedByPrincipalId: string | null;
  readonly createdAt: string;
  readonly expectedCurrentVersionId: string;
  readonly idempotencyKey: string;
  readonly inputDigest: string;
  readonly principalId: string;
  readonly projectId: string;
}

/** Values used to atomically change one artifact's default review mode. */
export interface ChangeArtifactReviewMode {
  readonly reviewMode: ReviewMode;
  readonly artifactId: string;
  readonly authorizedByPrincipalId: string | null;
  readonly createdAt: string;
  readonly expectedCurrentVersionId: string;
  readonly idempotencyKey: string;
  readonly inputDigest: string;
  readonly principalId: string;
  readonly projectId: string;
}

/** Values used to atomically set or remove one artifact's runtime declaration. */
export interface ChangeArtifactRuntime {
  readonly artifactId: string;
  readonly authorizedByPrincipalId: string | null;
  readonly createdAt: string;
  readonly expectedCurrentVersionId: string;
  readonly idempotencyKey: string;
  readonly inputDigest: string;
  readonly principalId: string;
  readonly projectId: string;
  /** The declaration to store, or null to remove the stored one. */
  readonly runtime: HashedRuntimeDeclaration | null;
}

/**
 * Values used to atomically hand one artifact to a new owner. The change is
 * recorded as a `change_access` action, because the owner decides who can see
 * a restricted artifact.
 */
export interface TransferArtifactOwnership {
  readonly artifactId: string;
  readonly authorizedByPrincipalId: string | null;
  readonly createdAt: string;
  readonly expectedCurrentVersionId: string;
  readonly idempotencyKey: string;
  readonly inputDigest: string;
  /** The new owner, an active member of the installation. */
  readonly ownerPrincipalId: string;
  readonly principalId: string;
  readonly projectId: string;
}

/** Values used to atomically replace one artifact's complete tag set. */
export interface ChangeArtifactTags {
  readonly artifactId: string;
  readonly authorizedByPrincipalId: string | null;
  readonly createdAt: string;
  readonly expectedCurrentVersionId: string;
  readonly idempotencyKey: string;
  readonly inputDigest: string;
  readonly principalId: string;
  readonly projectId: string;
  readonly tags: readonly string[];
}

/** Values used to atomically tombstone one artifact. */
export interface DeleteArtifact {
  readonly artifactId: string;
  readonly authorizedByPrincipalId: string | null;
  readonly createdAt: string;
  readonly expectedCurrentVersionId: string;
  readonly idempotencyKey: string;
  readonly inputDigest: string;
  readonly principalId: string;
  readonly projectId: string;
}

/**
 * What one reader may list besides open artifacts in open projects: every
 * restricted artifact and closed project, those that the reader owns or that
 * name the reader, or none.
 */
export type RestrictedArtifactScope =
  | {readonly kind: "all"}
  | {readonly kind: "none"}
  | {readonly kind: "owned"; readonly principalId: string};

/** Values used to read one bounded page of active artifacts. */
export interface ListArtifacts {
  readonly comments: "all" | "with" | "without";
  readonly cursor: PageCursor | null;
  /** Only artifacts in this folder, when supplied. */
  readonly folderId: string | null;
  readonly limit: number;
  /** Only artifacts that the reader pinned (true) or did not pin (false). */
  readonly pinned: boolean | null;
  readonly projectId: string;
  /** The person whose pins count. */
  readonly readerPrincipalId: string;
  /**
   * Which restricted artifacts the reader may see; others are filtered out.
   * The caller checks before that the reader enters the project.
   */
  readonly restrictedScope: RestrictedArtifactScope;
  /** Normalized name-substring or exact-tag search, when supplied. */
  readonly search?: string | null;
  readonly sort: "comments" | "newest";
  /** Exact normalized tag filters. An artifact matches when it has any selected tag. */
  readonly tags: readonly string[];
}

/** Values used to read one bounded page of artifact actions. */
export interface ListArtifactActions {
  readonly artifactId: string;
  readonly cursor: PageCursor | null;
  readonly limit: number;
  readonly projectId: string;
}

/** Values used to create one comment thread on one exact saved version. */
export interface CreateCommentThread {
  /** Opaque client-owned anchor value, or null for an unanchored thread. */
  readonly anchor: unknown;
  readonly artifactId: string;
  readonly author: CommentAuthor;
  readonly body: string;
  readonly createdAt: string;
  readonly id: string;
  readonly idempotencyKey: string;
  readonly installationId: string;
  readonly path: string | null;
  readonly projectId: string;
  readonly versionId: string;
}

/** Values used to read one bounded page of comment threads on one artifact. */
export interface ListCommentThreads {
  readonly artifactId: string;
  readonly cursor: PageCursor | null;
  /** Visibility of threads referenced by an active dispatch. */
  readonly dispatched: DispatchedThreadFilter;
  readonly limit: number;
  readonly projectId: string;
  /** Inclusive lower bound on updatedAt, or null for no lower bound. */
  readonly since: string | null;
  readonly state: CommentThreadState | null;
  readonly versionId: string | null;
}

/** One requested anchor replacement; a null anchor clears the stored value. */
export interface CommentAnchorChange {
  readonly anchor: unknown;
}

/** One requested comment state transition together with its attribution. */
export interface CommentStateChange {
  readonly resolvedAt: string | null;
  readonly resolvedBy: CommentAuthor | null;
  readonly state: CommentThreadState;
}

/**
 * Values used to change one comment thread. A null field is left unchanged.
 * The recorded action kind is `comment_resolve` or `comment_reopen` when the
 * command carries a state change, and `comment_update` otherwise.
 */
export interface UpdateCommentThread {
  readonly anchor: CommentAnchorChange | null;
  readonly artifactId: string;
  readonly authorizedByPrincipalId: string | null;
  readonly body: string | null;
  readonly principalId: string;
  readonly projectId: string;
  readonly state: CommentStateChange | null;
  readonly threadId: string;
  readonly updatedAt: string;
}

/** Values used to delete one comment thread together with its replies. */
export interface DeleteCommentThread {
  readonly artifactId: string;
  readonly authorizedByPrincipalId: string | null;
  readonly deletedAt: string;
  readonly principalId: string;
  readonly projectId: string;
  readonly threadId: string;
}

/** Values used to append one reply to one open comment thread. */
export interface CreateCommentReply {
  readonly artifactId: string;
  readonly author: CommentAuthor;
  readonly body: string;
  readonly createdAt: string;
  readonly id: string;
  readonly idempotencyKey: string;
  readonly projectId: string;
  readonly threadId: string;
}

/** Values used to change one reply's body. */
export interface UpdateCommentReply {
  readonly artifactId: string;
  readonly authorizedByPrincipalId: string | null;
  readonly body: string;
  readonly principalId: string;
  readonly projectId: string;
  readonly replyId: string;
  readonly threadId: string;
  readonly updatedAt: string;
}

/**
 * Values used to clear one artifact's matching comment threads in bulk.
 * Deletion semantics per thread match {@link DeleteCommentThread}: replies
 * cascade and one `comment_delete` action lands in the ledger. Threads held
 * by a queued, claimed, or delivered dispatch are skipped and counted.
 */
export interface ClearCommentThreads {
  readonly artifactId: string;
  readonly authorizedByPrincipalId: string | null;
  readonly clearedAt: string;
  readonly principalId: string;
  readonly projectId: string;
  readonly scope: CommentClearScope;
  /** Restricts the clear to threads on one saved version when present. */
  readonly versionId: string | null;
}

/** Values used to delete one reply from one comment thread. */
export interface DeleteCommentReply {
  readonly artifactId: string;
  readonly authorizedByPrincipalId: string | null;
  readonly deletedAt: string;
  readonly principalId: string;
  readonly projectId: string;
  readonly replyId: string;
  readonly threadId: string;
}

/**
 * Persistent comment operations required by the comment application service.
 * Every mutation appends its attributed action record in the same transaction.
 */
export interface CommentRepository {
  clearThreads(command: ClearCommentThreads): Promise<CommentThreadClearing>;
  createReply(command: CreateCommentReply): Promise<CommentReplyCreation>;
  createThread(command: CreateCommentThread): Promise<CommentThreadCreation>;
  deleteReply(command: DeleteCommentReply): Promise<void>;
  deleteThread(command: DeleteCommentThread): Promise<CommentThreadDeletion>;
  findIdempotentReply(
    projectId: string,
    idempotencyKey: string,
  ): Promise<CommentReplyRecord | null>;
  findIdempotentThread(
    projectId: string,
    idempotencyKey: string,
  ): Promise<CommentThreadRecord | null>;
  findThread(
    projectId: string,
    artifactId: string,
    threadId: string,
  ): Promise<CommentThreadRecord | null>;
  listReplies(threadId: string): Promise<readonly CommentReplyRecord[]>;
  listThreads(command: ListCommentThreads): Promise<CommentThreadPage>;
  updateReply(command: UpdateCommentReply): Promise<CommentReplyRecord>;
  updateThread(command: UpdateCommentThread): Promise<CommentThreadRecord>;
  /** Determine whether one saved version's manifest declares one exact path. */
  versionContainsPath(
    projectId: string,
    versionId: string,
    path: string,
  ): Promise<boolean>;
}

/** Binding values persisted when linking, capturing, or relinking one source file. */
export interface SourceBindingWrite {
  /** `device:inode:size:mtimeNs:ctimeNs` verified on the capturing descriptor. */
  readonly fingerprint: string;
  /** Canonicalized absolute path that already passed the section 4.3 ladder. */
  readonly path: string;
  readonly verifiedAt: string;
}

/**
 * Values used to atomically create one linked artifact together with its
 * source binding and its initial captured version.
 */
export interface CommitLinkedArtifact extends CommitNewArtifact {
  readonly binding: SourceBindingWrite;
}

/**
 * Values used to atomically commit one captured version while refreshing the
 * binding's fingerprint and freshness in the same transaction.
 */
export interface CommitCapturedVersion extends CommitArtifactVersion {
  readonly binding: SourceBindingWrite;
}

/** Values used to record one lazily observed source freshness state. */
export interface RecordSourceFreshness {
  readonly artifactId: string;
  readonly freshness: SourceFreshness;
  readonly projectId: string;
  readonly verifiedAt: string;
}

/** Values used to re-point one binding at a moved source file. */
export interface RelinkSourceBinding {
  readonly artifactId: string;
  readonly authorizedByPrincipalId: string | null;
  readonly binding: SourceBindingWrite;
  readonly createdAt: string;
  readonly idempotencyKey: string;
  readonly inputDigest: string;
  readonly principalId: string;
  readonly projectId: string;
}

/**
 * Persistent linked-artifact binding operations, implemented only by the
 * local SQLite backend. Link and capture commits keep binding state and
 * version state consistent in one transaction; the relink mutation appends
 * its attributed action record in the same transaction; freshness recording
 * is a lazy observation that never touches versions.
 */
export interface SourceBindingRepository {
  commitCapturedVersion(
    command: CommitCapturedVersion,
  ): Promise<PublishedVersion>;
  commitLinkedArtifact(command: CommitLinkedArtifact): Promise<PublishedVersion>;
  findSourceBinding(
    projectId: string,
    artifactId: string,
  ): Promise<SourceBindingRecord | null>;
  recordSourceFreshness(
    command: RecordSourceFreshness,
  ): Promise<SourceBindingRecord>;
  relinkSource(command: RelinkSourceBinding): Promise<SourceBindingRecord>;
}

/** Values used to register or refresh one live agent connection. */
export interface RegisterAgent {
  readonly agentSessionId: string | null;
  /** Already normalized: known keys only, defaults applied. */
  readonly capabilities: AgentCapabilities;
  readonly connectionKey: string;
  readonly displayName: string;
  /** Identity used only when the connection key inserts a new row. */
  readonly id: string;
  readonly installationId: string;
  readonly kind: RegisteredAgentKind;
  readonly principalId: string;
  readonly principalKind: PrincipalKind;
  readonly registeredAt: string;
  readonly workingDirectory: string;
}

/** Values used to create one dispatch and mark its threads atomically. */
export interface CreateAgentDispatch {
  readonly agentDisplayName: string;
  readonly agentId: string;
  /** Null for a bundle of comment threads. */
  readonly content: DispatchContent | null;
  readonly createdAt: string;
  readonly id: string;
  readonly idempotencyKey: string;
  readonly installationId: string;
  readonly note: string | null;
  readonly projectId: string;
  /** Threads of restricted artifacts outside this scope count as missing. */
  readonly restrictedScope: RestrictedArtifactScope;
  readonly sender: CommentAuthor;
  readonly threadIds: readonly string[];
}

/** Values used to report one claimed dispatch as delivered. */
export interface MarkDispatchDelivered {
  /** The reporting agent; a non-holder report is a state conflict. */
  readonly agentId: string;
  readonly deliveredAt: string;
  readonly dispatchId: string;
  readonly installationId: string;
}

/** Values used to report one dispatch as permanently failed. */
export interface MarkDispatchFailed {
  /** The reporting agent; a non-holder report is a state conflict. */
  readonly agentId: string;
  readonly dispatchId: string;
  readonly failedAt: string;
  readonly installationId: string;
  readonly reason: string;
}

/**
 * Values used to store one activity beacon on one registered agent. Display
 * metadata only: the write always lands, and the read side decays it.
 */
export interface RecordAgentActivity {
  readonly agentId: string;
  readonly installationId: string;
  readonly observedAt: string;
  readonly state: AgentBeaconState;
}

/** Values used to cancel one queued or claimed dispatch. */
export interface CancelAgentDispatch {
  readonly canceledAt: string;
  readonly dispatchId: string;
  readonly installationId: string;
  readonly projectId: string;
}

/** Values used to read one bounded page of dispatches, newest first. */
export interface ListAgentDispatches {
  readonly agentId: string | null;
  readonly cursor: PageCursor | null;
  readonly installationId: string;
  /** Null reads each kind. */
  readonly kind: AgentDispatchKind | null;
  readonly limit: number;
  /** Read time used to apply lazy dispatch transitions before shaping. */
  readonly now: string;
  readonly projectId: string;
  readonly state: AgentDispatchState | null;
}

/**
 * Persistent agent-registry and dispatch-mailbox operations. Dispatch
 * creation validates and marks its threads in one transaction; claim,
 * failure, and cancellation apply their state checks and thread markers in
 * one transaction; reads apply the lazy transitions (lease reclaim,
 * agent_unavailable failure, addressed inference) before shaping.
 */
export interface AgentDispatchRepository {
  /** The people and the agents that comments mention. */
  readonly commentMentions: CommentMentionRepository;
  /** The subscriptions of the mailboxes to artifact comments. */
  readonly commentWatches: CommentWatchRepository;
  /** The questions that dispatches carry from a page to an agent. */
  readonly pageQuestions: PageQuestionRepository;
  cancelDispatch(command: CancelAgentDispatch): Promise<AgentDispatchRecord>;
  /**
   * Claim the oldest queued dispatch. A heartbeat attempt (the first attempt
   * of one held poll request) refreshes the agent's liveness and sweeps
   * expired leases unconditionally; a re-check attempt inside the same held
   * request stays a pure read while nothing is claimable, and only opens the
   * write path — which also refreshes liveness — when it finds an expired
   * lease to reclaim or a queued dispatch to claim.
   */
  claimNextDispatch(
    agentId: string,
    now: string,
    bumpHeartbeat: boolean,
    /** The projects that the holder of the mailbox enters. */
    scope: RestrictedArtifactScope,
  ): Promise<AgentDispatchRecord | null>;
  createDispatch(command: CreateAgentDispatch): Promise<AgentDispatchCreation>;
  disconnectAgent(installationId: string, agentId: string): Promise<void>;
  findAgent(
    installationId: string,
    agentId: string,
  ): Promise<RegisteredAgentRecord | null>;
  findDispatch(
    installationId: string,
    dispatchId: string,
    now: string,
  ): Promise<AgentDispatchRecord | null>;
  /**
   * List live agents with their dispatch-derived presence, lazily deleting
   * rows past their polling retention.
   */
  listAgents(
    installationId: string,
    now: string,
  ): Promise<readonly RegisteredAgentPresence[]>;
  listDispatches(command: ListAgentDispatches): Promise<AgentDispatchPage>;
  markDelivered(command: MarkDispatchDelivered): Promise<AgentDispatchRecord>;
  markFailed(command: MarkDispatchFailed): Promise<AgentDispatchRecord>;
  /** Stamp addressed when every bundle thread is resolved, exactly once. */
  observeAddressed(
    dispatchId: string,
    now: string,
  ): Promise<AgentDispatchRecord | null>;
  /** Store one activity beacon; overwrites the previous one regardless. */
  recordActivity(command: RecordAgentActivity): Promise<void>;
  registerAgent(command: RegisterAgent): Promise<RegisteredAgentRecord>;
}

/** Values persisted when issuing a one-time private-content bootstrap. */
export type CreateContentBootstrap = ContentBootstrapRecord;

/** Values persisted for one short-lived exact-version Review preview lease. */
export type CreatePreviewLease = ContentSessionRecord;

/** Values used to atomically exchange a bootstrap for a browser session. */
export interface ExchangeContentBootstrap {
  readonly bootstrapTokenDigest: string;
  readonly contentToken: string;
  readonly exchangedAt: string;
  readonly session: {
    readonly createdAt: string;
    readonly expiresAt: string;
    readonly tokenDigest: string;
  };
}

export interface CreateStagedUpload {
  readonly createdAt: string;
  readonly expiresAt: string;
  readonly files: readonly {
    readonly entry: CanonicalManifest["entries"][number];
    readonly storageToken: string;
  }[];
  /** SHA-256 of the upload grant, or null when no grant was issued. */
  readonly grantDigest: string | null;
  readonly id: string;
  readonly manifest: CanonicalManifest;
  readonly principalId: string;
  readonly projectId: string;
}

/** Values persisted when creating one project. */
export interface CreateProject extends ProjectRecord {
  readonly authorizedByPrincipalId: string | null;
}

/** Values used to change one project's label. */
export interface RenameProject {
  readonly name: string;
  readonly projectId: string;
}

/** Values used to archive or unarchive one project. */
export interface SetProjectArchive {
  readonly archivedAt: string | null;
  readonly projectId: string;
}

/** Persistent project operations required by the project application service. */
export interface ProjectRepository {
  readonly projectAccess: ProjectAccessRepository;
  createProject(command: CreateProject): Promise<ProjectRecord>;
  findProject(projectId: string): Promise<ProjectRecord | null>;
  /** List the projects that the reader enters. */
  listProjects(scope: RestrictedArtifactScope): Promise<readonly ProjectRecord[]>;
  renameProject(command: RenameProject): Promise<ProjectRecord>;
  setProjectArchive(command: SetProjectArchive): Promise<ProjectRecord>;
}

export interface ArtifactRepository {
  readonly deletedData: DeletedDataRepository;
  readonly storageUsage: StorageUsageRepository;
  readonly publicLinkBlocks: PublicLinkBlockRepository;
  assertPublicationSourceReady(
    source: PublicationSource,
    manifestDigest: string,
    commitTime: string,
  ): Promise<void>;
  close(): void;
  commitNewArtifact(command: CommitNewArtifact): Promise<PublishedVersion>;
  commitVersion(command: CommitArtifactVersion): Promise<PublishedVersion>;
  changeReviewMode(command: ChangeArtifactReviewMode): Promise<ArtifactState>;
  changeAccessSetting(command: ChangeArtifactAccessSetting): Promise<ArtifactState>;
  changeTags(command: ChangeArtifactTags): Promise<ArtifactState>;
  deleteArtifact(command: DeleteArtifact): Promise<ArtifactDeletion>;
  findArtifact(projectId: string, artifactId: string): Promise<ArtifactRecord | null>;
  findArtifactForAdministration(
    projectId: string,
    artifactId: string,
  ): Promise<ArtifactRecord | null>;
  /**
   * Read one saved version and its manifest without re-reading the artifact.
   * Callers must have already established the artifact exists and is live.
   */
  findVersionRecord(
    projectId: string,
    artifactId: string,
    versionId: string,
  ): Promise<ArtifactVersion | null>;
  findCurrentVersion(
    projectId: string | null,
    artifactId: string,
  ): Promise<PublishedVersion | null>;
  findIdempotentPublication(
    projectId: string,
    idempotencyKey: string,
    inputDigest: string,
  ): Promise<PublishedVersion | null>;
  findVersionContent(
    contentToken: string,
    path: string,
    fallback: "entry" | "none",
  ): Promise<VersionContent | null>;
  listArtifactActions(command: ListArtifactActions): Promise<ArtifactActionPage>;
  listArtifacts(command: ListArtifacts): Promise<ArtifactPage>;
  listArtifactVersions(
    projectId: string,
    artifactId: string,
  ): Promise<readonly VersionRecord[]>;
  restoreVersion(command: RestoreArtifactVersion): Promise<ArtifactState>;
  transferOwnership(command: TransferArtifactOwnership): Promise<ArtifactState>;
}

/** Persistent capabilities required by the artifact runtime. */
export interface ArtifactRuntimeRepository {
  /**
   * Store or remove the declaration, and record one `change_runtime` action.
   * An exact retry returns the original result without a new action.
   */
  changeRuntime(command: ChangeArtifactRuntime): Promise<ArtifactRuntimeChange>;
  findRuntime(projectId: string, artifactId: string): Promise<ArtifactRuntime>;
}

/** Selects one page of documents in document ID order. */
export interface ListArtifactDocuments {
  /** Return only documents after this ID, or start at the first one. */
  readonly after: string | null;
  readonly area: DocumentArea;
  readonly collection: string;
  readonly limit: number;
  /** End the page before its documents exceed this size, except the first one. */
  readonly maximumBytes: number;
}

/** Selects the collections with a change after one revision. */
export interface ListChangedCollections {
  readonly after: number;
  readonly artifactId: string;
  /** Include the personal area of this principal. Null includes none. */
  readonly personalOwnerId: string | null;
}

/** One page of documents. */
export interface ArtifactDocumentPage {
  readonly documents: readonly StoredDocument[];
  readonly hasMore: boolean;
}

/** The number of documents in one collection. */
export interface ArtifactDocumentCount {
  readonly collection: string;
  readonly documentCount: number;
}

/** The limits that the database checks in the transaction of a write. */
export type DocumentQuotaLimits = Pick<
  DocumentLimits,
  "artifactBytes" | "artifactDocuments" | "installationBytes"
>;

/** The writes of one principal in one artifact during one minute. */
export interface DocumentWriteCount {
  /** The number of the minute since 1970-01-01T00:00:00Z. */
  readonly minute: number;
  readonly writes: number;
}

/** Values used to count writes before the server checks them. */
export interface CountDocumentWrites extends DocumentWriteCount {
  readonly artifactId: string;
  readonly principalId: string;
}

/**
 * Values used to store one document, if nothing that the caller read has
 * changed since then.
 */
export interface PutArtifactDocument {
  readonly address: DocumentAddress;
  /** The declaration that allowed the write. */
  readonly declarationHash: string;
  /** The revision that the caller read, or null if the document did not exist. */
  readonly expectedRevision: number | null;
  readonly limits: DocumentQuotaLimits;
  readonly principalId: string;
  readonly projectId: string;
  readonly sizeBytes: number;
  readonly valueJson: string;
  /** Replaces the key of the previous write, also if it is null. */
  readonly writeKey: DocumentWriteKey | null;
  /** The visitor ID to store if the principal has none in this artifact. */
  readonly visitorId: string;
  readonly writtenAt: string;
}

/** Values used to delete one document, under the same condition as a write. */
export interface DeleteArtifactDocument {
  /**
   * Set when a principal deletes another person's document. The deletion then
   * records one `delete_runtime_document` action.
   */
  readonly action: {
    readonly authorizedByPrincipalId: string | null;
    readonly principalId: string;
  } | null;
  readonly address: DocumentAddress;
  /** The declaration that allowed the deletion, or null if there was none. */
  readonly declarationHash: string | null;
  readonly deletedAt: string;
  readonly expectedRevision: number;
  readonly projectId: string;
}

/** One document that a batch deletes. */
export interface BatchDocumentDeletion {
  readonly address: DocumentAddress;
  readonly expectedRevision: number;
  /** True if the principal did not create the document. Records one action. */
  readonly recordsAction: boolean;
}

/** One document that a batch creates or changes. */
export interface BatchDocumentWrite {
  readonly address: DocumentAddress;
  /** The revision that the caller read, or null if the document did not exist. */
  readonly expectedRevision: number | null;
  /** The new revision is the first revision of the batch plus this number. */
  readonly revisionOffset: number;
  readonly sizeBytes: number;
  readonly valueJson: string;
}

/** Recognizes a retry of one batch and gives its result. */
export interface DocumentBatchReceipt {
  /** For each write of the batch, whether its document existed before. */
  readonly existed: readonly boolean[];
  readonly idempotencyKey: string;
  readonly inputDigest: string;
}

/** The stored receipt of a batch that was applied. */
export interface AppliedDocumentBatch extends DocumentBatchReceipt {
  readonly appliedAt: string;
  readonly firstRevision: number;
}

/**
 * Values used to change several documents of one artifact, if nothing that the
 * caller read has changed since then.
 */
export interface ApplyDocumentBatch {
  readonly appliedAt: string;
  readonly artifactId: string;
  readonly authorizedByPrincipalId: string | null;
  /** The declaration that allowed the batch, or null if there was none. */
  readonly declarationHash: string | null;
  /** Applies before the writes. */
  readonly deletions: readonly BatchDocumentDeletion[];
  /** Deletes the receipts of the artifact that are older. */
  readonly expireReceiptsBefore: string;
  readonly limits: DocumentQuotaLimits;
  readonly principalId: string;
  readonly projectId: string;
  readonly receipt: DocumentBatchReceipt;
  /** The visitor ID to store if the principal has none in this artifact. */
  readonly visitorId: string;
  /**
   * The writes that reduce the size of a document come first. The quota is then
   * exceeded during the batch only if the result of the batch exceeds it.
   */
  readonly writes: readonly BatchDocumentWrite[];
}

/** Values used to store the answer of one person to the current declaration. */
export interface RecordDocumentConsent extends DocumentConsent {
  readonly answeredAt: string;
  readonly artifactId: string;
  readonly principalId: string;
  /** The visitor ID to store if the principal has none in this artifact. */
  readonly visitorId: string;
}

/** One person who accepted a declaration, with that person's visitor ID. */
export interface AcceptedVisitor {
  readonly principalId: string;
  readonly visitorId: string;
}

/** Persistent capabilities required by the documents of artifacts. */
export interface ArtifactDataRepository {
  /**
   * Apply one batch and return its first revision. Returns null, and changes
   * nothing, if a document or the declaration changed after the caller read
   * them, or if the principal already used the idempotency key. Fails without a
   * change if the batch exceeds the quota.
   */
  applyDocumentBatch(command: ApplyDocumentBatch): Promise<number | null>;
  countDocuments(area: DocumentArea): Promise<readonly ArtifactDocumentCount[]>;
  /** Add up the size and the number of documents of each stored collection. */
  measureCollections(artifactId: string): Promise<readonly CollectionUsage[]>;
  /** Find the ID of one principal for an artifact, or null before the first write or answer. */
  findVisitorId(artifactId: string, principalId: string): Promise<string | null>;
  /**
   * Add writes to the count of one principal in the current minute, and return
   * the new count. Returns null if the artifact never had a declaration. If the
   * clock of another server is ahead, the count can be of the next minute.
   */
  countDocumentWrites(command: CountDocumentWrites): Promise<DocumentWriteCount | null>;
  /**
   * Delete one document. Returns false, and changes nothing, if the document or
   * the declaration changed after the caller read them.
   */
  deleteDocument(command: DeleteArtifactDocument): Promise<boolean>;
  findConsent(
    artifactId: string,
    principalId: string,
  ): Promise<VisitorConsent | null>;
  findDocumentBatch(
    artifactId: string,
    principalId: string,
    idempotencyKey: string,
  ): Promise<AppliedDocumentBatch | null>;
  findDocument(address: DocumentAddress): Promise<StoredDocument | null>;
  /** Read several documents. The result has one entry for each address. */
  findDocuments(
    addresses: readonly DocumentAddress[],
  ): Promise<readonly (StoredDocument | null)[]>;
  findDocumentUsage(artifactId: string): Promise<DocumentUsage>;
  /** Read the total size of the documents of all artifacts. */
  findInstallationBytes(): Promise<number>;
  /**
   * Read the revision of the last change of an artifact, or null if it never had
   * a declaration. A write and a deletion each take a new revision.
   */
  findLastRevision(artifactId: string): Promise<number | null>;
  /** List every person whose last answer accepted exactly this declaration. */
  listAcceptedVisitors(
    artifactId: string,
    declarationHash: string,
  ): Promise<readonly AcceptedVisitor[]>;
  /**
   * List the shared collections, and the personal collections of one principal,
   * that changed after a revision. A collection that became empty is in the list
   * only for the next `keptEmptyCollectionRevisions` revisions.
   */
  listChangedCollections(
    query: ListChangedCollections,
  ): Promise<readonly CollectionReference[]>;
  listDocuments(query: ListArtifactDocuments): Promise<ArtifactDocumentPage>;
  /**
   * Store one document and return its new revision. Returns null, and changes
   * nothing, if the document or the declaration changed after the caller read
   * them. Fails without a change if the write exceeds the quota.
   */
  putDocument(command: PutArtifactDocument): Promise<number | null>;
  /**
   * Replace the answer of one person. Returns false, and changes nothing, if
   * the artifact no longer has the declaration that the person answered.
   */
  recordConsent(command: RecordDocumentConsent): Promise<boolean>;
}

/** Values used to reserve the quota and the record of one file. */
export interface ReserveUploadedFile {
  readonly artifactId: string;
  readonly createdAt: string;
  /** The declaration that allowed the upload. */
  readonly declarationHash: string;
  /** The reservation ends at this time if the bytes do not arrive. */
  readonly expiresAt: string;
  readonly fileId: string;
  /** The digest of the grant that can send the bytes, or null without a grant. */
  readonly grantDigest: string | null;
  readonly limits: Pick<DocumentLimits, "files" | "filesBytes">;
  readonly mediaType: string;
  readonly name: string;
  readonly principalId: string;
  readonly projectId: string;
  readonly sha256: string;
  readonly size: number;
  /** The visitor ID to store if the principal has none in this artifact. */
  readonly visitorId: string;
}

/** One reservation that waits for the bytes of its file. */
export interface UploadedFileReservation extends
  Pick<ReserveUploadedFile, "expiresAt" | "grantDigest" | "mediaType" | "sha256" | "size">
{
  /** When the project of the artifact was archived, or null while it is active. */
  readonly projectArchivedAt: string | null;
}

/**
 * Persistent capabilities required by the uploaded files of artifacts. Only a
 * complete file can be found or listed. A reservation counts in the quota.
 */
export interface UploadedFileRepository {
  /**
   * Make a reserved file visible. Returns the file, or null if the reservation
   * no longer exists.
   */
  completeFile(
    artifactId: string,
    fileId: string,
    completedAt: string,
  ): Promise<StoredUploadedFile | null>;
  /** Delete one file or one reservation. Returns false if there is none. */
  deleteFile(artifactId: string, fileId: string): Promise<boolean>;
  findFile(artifactId: string, fileId: string): Promise<StoredUploadedFile | null>;
  findReservation(
    artifactId: string,
    fileId: string,
  ): Promise<UploadedFileReservation | null>;
  /** List the newest files first, after one position. */
  listFiles(
    artifactId: string,
    after: UploadedFilePosition | null,
    limit: number,
  ): Promise<readonly StoredUploadedFile[]>;
  /**
   * Reserve one file, and remove the expired reservations of the artifact.
   * Returns false, and changes nothing, if the declaration changed or the
   * project does not accept work. Fails without a change above the quota.
   */
  reserveFile(command: ReserveUploadedFile): Promise<boolean>;
}

/** The entry of one person, until it expires. */
export interface RenewPresence extends Pick<PresenceEntry, "visitorId"> {
  /** Null keeps the state, or stores an empty one in a new entry. */
  readonly state: PresenceEntry["state"] | null;
  readonly artifactId: string;
  readonly expiresAt: string;
  readonly principalId: string;
}

/** One new event, unless its person already has the most events that stay. */
export interface SendPageEvent extends PageEvent {
  readonly artifactId: string;
  readonly expiresAt: string;
  readonly maximumEvents: number;
  readonly principalId: string;
  readonly sentAt: string;
}

/**
 * Persistent capabilities required by the presence and the events of pages.
 * The rows are temporary: no read returns an expired one.
 */
export interface PagePresenceRepository {
  /** Delete each expired row of the installation. */
  deleteExpired(now: string): Promise<void>;
  /** Return the number of the last event that is stored, or null. */
  findLastEvent(artifactId: string): Promise<number | null>;
  /** List the first events after a number, in their order. */
  listEvents(
    artifactId: string,
    after: number,
    now: string,
    limit: number,
  ): Promise<readonly StoredPageEvent[]>;
  /** List the people of one artifact in a fixed order. */
  listPresence(artifactId: string, now: string, limit: number): Promise<readonly PresenceEntry[]>;
  renewPresence(command: RenewPresence): Promise<void>;
  /** Store one event. Returns false, and stores nothing, above the limit. */
  sendEvent(command: SendPageEvent): Promise<boolean>;
}

/** Persistent capabilities required by private browser content sessions. */
export interface ContentSessionRepository {
  createContentBootstrap(
    command: CreateContentBootstrap,
  ): Promise<ContentBootstrapRecord>;
  exchangeContentBootstrap(
    command: ExchangeContentBootstrap,
  ): Promise<ContentSessionRecord | null>;
  findContentSession(
    tokenDigest: string,
    contentToken: string,
    requestTime: string,
  ): Promise<ContentSessionRecord | null>;
  createPreviewLease(command: CreatePreviewLease): Promise<ContentSessionRecord>;
  findPreviewLease(
    tokenDigest: string,
    requestTime: string,
  ): Promise<ContentSessionRecord | null>;
}

/** Who owns a staged upload and which grant, if any, may append its files. */
export interface StagedUploadGrantRecord {
  readonly grantDigest: string | null;
  readonly principalId: string;
  /** When the upload's project was archived, or null while it is active. */
  readonly projectArchivedAt: string | null;
  readonly projectId: string;
}

export interface StagedUploadRepository {
  createStagedUpload(command: CreateStagedUpload): Promise<StagedUpload>;
  findStagedUpload(
    projectId: string,
    uploadId: string,
    principalId: string,
  ): Promise<StagedUpload | null>;
  findStagedUploadGrant(uploadId: string): Promise<StagedUploadGrantRecord | null>;
  markStagedFileUploaded(
    projectId: string,
    uploadId: string,
    principalId: string,
    storageToken: string,
    uploadedAt: string,
  ): Promise<StagedUpload>;
  listExpiredStagedUploads(
    expiredBefore: string,
    limit: number,
  ): Promise<readonly ExpiredStagedUpload[]>;
  removeExpiredStagedUpload(
    uploadId: string,
    expiredBefore: string,
  ): Promise<boolean>;
}

export interface Clock {
  now(): Date;
}

export interface IdGenerator {
  agentDispatchId(): string;
  artifactId(): string;
  commentNoticeId(): string;
  commentReplyId(): string;
  commentThreadId(): string;
  contentToken(): string;
  folderId(): string;
  fileId(): string;
  projectId(): string;
  registeredAgentId(): string;
  stagedFileToken(): string;
  uploadId(): string;
  versionId(): string;
  visitorId(): string;
}
