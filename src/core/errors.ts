import { Schema } from "effect";

/** Stable error codes exposed by Artifact Server protocols. */
export const errorCodes = {
  agentNotFound: "AGENT_NOT_FOUND",
  artifactNotFound: "ARTIFACT_NOT_FOUND",
  artifactMutationConflict: "ARTIFACT_MUTATION_CONFLICT",
  authorizationDenied: "AUTHORIZATION_DENIED",
  authenticationRequired: "AUTHENTICATION_REQUIRED",
  commentNotFound: "COMMENT_NOT_FOUND",
  commentResolved: "COMMENT_RESOLVED",
  consentRequired: "CONSENT_REQUIRED",
  dataAccessDenied: "DATA_ACCESS_DENIED",
  dataQuotaExceeded: "DATA_QUOTA_EXCEEDED",
  dataRateLimited: "DATA_RATE_LIMITED",
  requestRateLimited: "REQUEST_RATE_LIMITED",
  dispatchNotFound: "DISPATCH_NOT_FOUND",
  dispatchStateConflict: "DISPATCH_STATE_CONFLICT",
  documentConflict: "DOCUMENT_CONFLICT",
  documentNotFound: "DOCUMENT_NOT_FOUND",
  documentTooLarge: "DOCUMENT_TOO_LARGE",
  fileRefused: "FILE_REFUSED",
  fileTooLarge: "FILE_TOO_LARGE",
  contentBootstrapRejected: "CONTENT_BOOTSTRAP_REJECTED",
  contentNotPublic: "CONTENT_NOT_PUBLIC",
  fileAlreadyExists: "FILE_ALREADY_EXISTS",
  fileNotEditable: "FILE_NOT_EDITABLE",
  fileNotFound: "FILE_NOT_FOUND",
  folderAlreadyExists: "FOLDER_ALREADY_EXISTS",
  folderNotFound: "FOLDER_NOT_FOUND",
  idempotencyConflict: "IDEMPOTENCY_CONFLICT",
  identityAdmissionDenied: "IDENTITY_ADMISSION_DENIED",
  identityConflict: "IDENTITY_CONFLICT",
  identityNotFound: "IDENTITY_NOT_FOUND",
  identityProviderFailure: "IDENTITY_PROVIDER_FAILURE",
  interactiveLoginUnavailable: "INTERACTIVE_LOGIN_UNAVAILABLE",
  invalidComment: "INVALID_COMMENT",
  invalidCapabilityRequest: "INVALID_CAPABILITY_REQUEST",
  invalidRuntimeDeclaration: "INVALID_RUNTIME_DECLARATION",
  invalidDispatch: "INVALID_DISPATCH",
  invalidDocument: "INVALID_DOCUMENT",
  libraryLimitReached: "LIBRARY_LIMIT_REACHED",
  invalidInput: "INVALID_INPUT",
  invalidLinkPath: "INVALID_LINK_PATH",
  invalidManifestPath: "INVALID_MANIFEST_PATH",
  linkPathOutsideRoots: "LINK_PATH_OUTSIDE_ROOTS",
  linkPathProtected: "LINK_PATH_PROTECTED",
  methodNotAllowed: "METHOD_NOT_ALLOWED",
  mediaPreviewContextRequired: "MEDIA_PREVIEW_CONTEXT_REQUIRED",
  mediaPreviewTypeUnsupported: "MEDIA_PREVIEW_TYPE_UNSUPPORTED",
  capabilityUnavailable: "CAPABILITY_UNAVAILABLE",
  sourceDrifted: "SOURCE_DRIFTED",
  sourceMissing: "SOURCE_MISSING",
  sourceUnreadable: "SOURCE_UNREADABLE",
  publicLinkBlocked: "PUBLIC_LINK_BLOCKED",
  publishConflict: "PUBLISH_CONFLICT",
  projectArchived: "PROJECT_ARCHIVED",
  projectConflict: "PROJECT_CONFLICT",
  projectNotFound: "PROJECT_NOT_FOUND",
  projectSelectionRequired: "PROJECT_SELECTION_REQUIRED",
  runtimeNotDeclared: "RUNTIME_NOT_DECLARED",
  templateNotFound: "TEMPLATE_NOT_FOUND",
  watchLimitReached: "WATCH_LIMIT_REACHED",
  textNotFound: "TEXT_NOT_FOUND",
  textNotUnique: "TEXT_NOT_UNIQUE",
  uploadClosed: "UPLOAD_CLOSED",
  uploadExpired: "UPLOAD_EXPIRED",
  uploadFileNotFound: "UPLOAD_FILE_NOT_FOUND",
  uploadIncomplete: "UPLOAD_INCOMPLETE",
  uploadNotFound: "UPLOAD_NOT_FOUND",
  versionNotFound: "VERSION_NOT_FOUND",
  workspaceNotFound: "WORKSPACE_NOT_FOUND",
  workspaceUnavailable: "WORKSPACE_UNAVAILABLE",
} as const;

/** One stable error code exposed by an Artifact Server protocol. */
export type ErrorCode = (typeof errorCodes)[keyof typeof errorCodes];

const messageField = {message: Schema.String};

/** The requested artifact does not exist in the installation. */
export class ArtifactNotFound extends Schema.TaggedError<ArtifactNotFound>()(
  "ArtifactNotFound",
  messageField,
) {}

/** The artifact changed after a management client read its current state. */
export class ArtifactMutationConflict extends Schema.TaggedError<ArtifactMutationConflict>()(
  "ArtifactMutationConflict",
  messageField,
) {}

/** The request did not contain a valid supported credential. */
export class AuthenticationRequired extends Schema.TaggedError<AuthenticationRequired>()(
  "AuthenticationRequired",
  messageField,
) {}

/** A verified external identity is not admitted to this installation. */
export class IdentityAdmissionDenied extends Schema.TaggedError<IdentityAdmissionDenied>()(
  "IdentityAdmissionDenied",
  messageField,
) {}

/**
 * A browser login completed at the provider for a person this installation
 * does not admit. It keeps the provider-reported email so the browser that
 * just signed in can be told which account was used; never project it into
 * API or MCP error bodies.
 */
export class InteractiveLoginDenied extends Schema.TaggedError<InteractiveLoginDenied>()(
  "InteractiveLoginDenied",
  {
    message: Schema.String,
    providerEmail: Schema.String,
    returnTo: Schema.String,
  },
) {}

/** An identity-management command conflicts with current installation state. */
export class IdentityConflict extends Schema.TaggedError<IdentityConflict>()(
  "IdentityConflict",
  messageField,
) {}

/** A requested member, session, or API key does not exist. */
export class IdentityNotFound extends Schema.TaggedError<IdentityNotFound>()(
  "IdentityNotFound",
  messageField,
) {}

/** Interactive browser login is not configured for this installation. */
export class InteractiveLoginUnavailable extends Schema.TaggedError<InteractiveLoginUnavailable>()(
  "InteractiveLoginUnavailable",
  messageField,
) {}

/** A configured external identity provider could not complete its operation. */
export class IdentityProviderFailure extends Schema.TaggedError<IdentityProviderFailure>()(
  "IdentityProviderFailure",
  messageField,
) {}

/** An interactive login attempt is invalid, expired, or already consumed. */
export class LoginAttemptRejected extends Schema.TaggedError<LoginAttemptRejected>()(
  "LoginAttemptRejected",
  messageField,
) {}

/** The requested comment thread or reply does not exist on the artifact. */
export class CommentNotFound extends Schema.TaggedError<CommentNotFound>()(
  "CommentNotFound",
  messageField,
) {}

/** A reply was attempted on a comment thread that is already resolved. */
export class CommentResolved extends Schema.TaggedError<CommentResolved>()(
  "CommentResolved",
  messageField,
) {}

/** A comment body, anchor, or file path does not meet the comment contract. */
export class InvalidComment extends Schema.TaggedError<InvalidComment>()(
  "InvalidComment",
  messageField,
) {}

/** The requested registered agent does not exist in this installation. */
export class AgentNotFound extends Schema.TaggedError<AgentNotFound>()(
  "AgentNotFound",
  messageField,
) {}

/** The requested agent dispatch does not exist in this project. */
export class AgentDispatchNotFound extends Schema.TaggedError<AgentDispatchNotFound>()(
  "AgentDispatchNotFound",
  messageField,
) {}

/** A dispatch registration or bundle does not meet the dispatch contract. */
export class InvalidDispatch extends Schema.TaggedError<InvalidDispatch>()(
  "InvalidDispatch",
  messageField,
) {}

/** A dispatch report, claim, or cancellation conflicts with its state. */
export class DispatchStateConflict extends Schema.TaggedError<DispatchStateConflict>()(
  "DispatchStateConflict",
  messageField,
) {}

/** The authenticated principal is not permitted to perform the operation. */
export class AuthorizationDenied extends Schema.TaggedError<AuthorizationDenied>()(
  "AuthorizationDenied",
  messageField,
) {}

/** A private-content bootstrap cannot be exchanged. */
export class ContentBootstrapRejected extends Schema.TaggedError<ContentBootstrapRejected>()(
  "ContentBootstrapRejected",
  messageField,
) {}

/** A private version request lacks its exact version-scoped browser session. */
export class ContentSessionRequired extends Schema.TaggedError<ContentSessionRequired>()(
  "ContentSessionRequired",
  messageField,
) {}

/** The requested saved version does not exist on the named artifact. */
export class VersionNotFound extends Schema.TaggedError<VersionNotFound>()(
  "VersionNotFound",
  messageField,
) {}

/** The requested path does not exist in the saved version. */
export class FileNotFound extends Schema.TaggedError<FileNotFound>()(
  "FileNotFound",
  messageField,
) {}

/** A copy names a path that the target already has, without `replace`. */
export class FileAlreadyExists extends Schema.TaggedError<FileAlreadyExists>()(
  "FileAlreadyExists",
  messageField,
) {}

/** The file is not text, is not valid UTF-8, or is too large to edit. */
export class FileNotEditable extends Schema.TaggedError<FileNotEditable>()(
  "FileNotEditable",
  messageField,
) {}

/** The project has no folder with this ID. */
export class FolderNotFound extends Schema.TaggedError<FolderNotFound>()(
  "FolderNotFound",
  messageField,
) {}

/** Another folder of the project has this name, without regard to case. */
export class FolderNameTaken extends Schema.TaggedError<FolderNameTaken>()(
  "FolderNameTaken",
  messageField,
) {}

/** A folder name is empty, is too long, or has control characters. */
export class InvalidFolderName extends Schema.TaggedError<InvalidFolderName>()(
  "InvalidFolderName",
  messageField,
) {}

/** An icon is not a name of the list and not a drawing that the server accepts. */
export class InvalidArtifactIcon extends Schema.TaggedError<InvalidArtifactIcon>()(
  "InvalidArtifactIcon",
  messageField,
) {}

/** An uploaded logo is too large, or is not an image that the server accepts. */
export class InvalidLogo extends Schema.TaggedError<InvalidLogo>()(
  "InvalidLogo",
  messageField,
) {}

/** The artifact is not a template. */
export class TemplateNotFound extends Schema.TaggedError<TemplateNotFound>()(
  "TemplateNotFound",
  messageField,
) {}

/** The description of a template is empty, is too long, or has control characters. */
export class InvalidTemplateDescription
  extends Schema.TaggedError<InvalidTemplateDescription>()(
    "InvalidTemplateDescription",
    messageField,
  )
{}

/** A project has the maximum of folders or templates, or a person of pins. */
export class LibraryLimitReached extends Schema.TaggedError<LibraryLimitReached>()(
  "LibraryLimitReached",
  messageField,
) {}

/** A mailbox has the maximum of watched artifacts. */
export class WatchLimitReached extends Schema.TaggedError<WatchLimitReached>()(
  "WatchLimitReached",
  messageField,
) {}

/** Files, edits, or a file range that an agent sent break a documented rule. */
export class InvalidFileInput extends Schema.TaggedError<InvalidFileInput>()(
  "InvalidFileInput",
  messageField,
) {}

/** The text to replace does not occur in the file or in the field of a document. */
export class TextNotFound extends Schema.TaggedError<TextNotFound>()(
  "TextNotFound",
  messageField,
) {}

/** The text to replace occurs more than once in the file or in the field. */
export class TextNotUnique extends Schema.TaggedError<TextNotUnique>()(
  "TextNotUnique",
  messageField,
) {}

/** An artifact name cannot be parsed into the supported domain value. */
export class InvalidArtifactName extends Schema.TaggedError<InvalidArtifactName>()(
  "InvalidArtifactName",
  messageField,
) {}

/** A project name cannot be parsed into the supported domain value. */
export class InvalidProjectName extends Schema.TaggedError<InvalidProjectName>()(
  "InvalidProjectName",
  messageField,
) {}

/** The requested project does not exist in this installation. */
export class ProjectNotFound extends Schema.TaggedError<ProjectNotFound>()(
  "ProjectNotFound",
  messageField,
) {}

/** The selected project is archived and cannot accept new work. */
export class ProjectArchived extends Schema.TaggedError<ProjectArchived>()(
  "ProjectArchived",
  messageField,
) {}

/** A project management command conflicts with its current lifecycle state. */
export class ProjectConflict extends Schema.TaggedError<ProjectConflict>()(
  "ProjectConflict",
  messageField,
) {}

/** An administrator or the operator of the service blocked this public link. */
export class PublicLinkBlocked extends Schema.TaggedError<PublicLinkBlocked>()(
  "PublicLinkBlocked",
  messageField,
) {}

/** More than one active project exists and the caller must choose one. */
export class ProjectSelectionRequired extends Schema.TaggedError<ProjectSelectionRequired>()(
  "ProjectSelectionRequired",
  {message: Schema.String, projects: Schema.Array(Schema.Struct({id: Schema.String, name: Schema.String}))},
) {}

/** Artifact tags cannot be normalized into the supported metadata contract. */
export class InvalidArtifactTags extends Schema.TaggedError<InvalidArtifactTags>()(
  "InvalidArtifactTags",
  messageField,
) {}

/** A runtime declaration does not meet the declaration contract. */
export class InvalidRuntimeDeclaration extends Schema.TaggedError<InvalidRuntimeDeclaration>()(
  "InvalidRuntimeDeclaration",
  messageField,
) {}

/** A collection name, a document ID, or a document value is not valid. */
export class InvalidDocument extends Schema.TaggedError<InvalidDocument>()(
  "InvalidDocument",
  messageField,
) {}

/** A request of a page capability has a value that is not valid. */
export class InvalidCapabilityRequest extends Schema.TaggedError<InvalidCapabilityRequest>()(
  "InvalidCapabilityRequest",
  messageField,
) {}

/** The person has not accepted the current declaration of the artifact. */
export class ConsentRequired extends Schema.TaggedError<ConsentRequired>()(
  "ConsentRequired",
  messageField,
) {}

/** The access level of a collection refuses the operation. */
export class DataAccessDenied extends Schema.TaggedError<DataAccessDenied>()(
  "DataAccessDenied",
  messageField,
) {}

/** The artifact's declaration does not enable the requested data. */
export class RuntimeNotDeclared extends Schema.TaggedError<RuntimeNotDeclared>()(
  "RuntimeNotDeclared",
  messageField,
) {}

/** The requested document does not exist. */
export class DocumentNotFound extends Schema.TaggedError<DocumentNotFound>()(
  "DocumentNotFound",
  messageField,
) {}

/** A document has another revision than the caller expects. */
export class DocumentConflict extends Schema.TaggedError<DocumentConflict>()(
  "DocumentConflict",
  messageField,
) {}

/** A write exceeds the quota of the artifact or of the installation, for documents or for stored files. */
export class DataQuotaExceeded extends Schema.TaggedError<DataQuotaExceeded>()(
  "DataQuotaExceeded",
  messageField,
) {}

/** A principal wrote too often in one artifact during the current minute. */
export class DataRateLimited extends Schema.TaggedError<DataRateLimited>()(
  "DataRateLimited",
  {
    ...messageField,
    /** The seconds until the server accepts the writes of the principal again. */
    retryAfterSeconds: Schema.Int,
  },
) {}

/** The server does not store a file with this content. */
export class FileRefused extends Schema.TaggedError<FileRefused>()(
  "FileRefused",
  messageField,
) {}

/** One uploaded file exceeds the size limit. */
export class FileTooLarge extends Schema.TaggedError<FileTooLarge>()(
  "FileTooLarge",
  messageField,
) {}

/** One document exceeds the size limit. */
export class DocumentTooLarge extends Schema.TaggedError<DocumentTooLarge>()(
  "DocumentTooLarge",
  messageField,
) {}

/** One write of a batch failed, so the batch changed nothing. */
export class DocumentWriteRejected extends Schema.TaggedError<DocumentWriteRejected>()(
  "DocumentWriteRejected",
  {
    ...messageField,
    /** The position of the write in the batch. The first write has index 0. */
    index: Schema.Int,
    reason: Schema.Union([
      DataAccessDenied,
      DataQuotaExceeded,
      DocumentConflict,
      DocumentTooLarge,
      InvalidDocument,
      RuntimeNotDeclared,
      TextNotFound,
      TextNotUnique,
    ]),
  },
) {}

/** An idempotency key does not meet the publishing contract. */
export class InvalidIdempotencyKey extends Schema.TaggedError<InvalidIdempotencyKey>()(
  "InvalidIdempotencyKey",
  messageField,
) {}

/** A bounded list request contains an invalid page size or cursor. */
export class InvalidPagination extends Schema.TaggedError<InvalidPagination>()(
  "InvalidPagination",
  messageField,
) {}

/** A manifest contains no files. */
export class EmptyManifest extends Schema.TaggedError<EmptyManifest>()(
  "EmptyManifest",
  messageField,
) {}

/** A manifest's entry path does not name one of its files. */
export class MissingManifestEntry extends Schema.TaggedError<MissingManifestEntry>()(
  "MissingManifestEntry",
  messageField,
) {}

/** A manifest file declaration cannot be parsed safely. */
export class InvalidManifestFile extends Schema.TaggedError<InvalidManifestFile>()(
  "InvalidManifestFile",
  messageField,
) {}

/** A manifest path is unsafe or not portable. */
export class InvalidManifestPath extends Schema.TaggedError<InvalidManifestPath>()(
  "InvalidManifestPath",
  messageField,
) {}

/** Uploaded bytes do not match their declared length or fingerprint. */
export class UploadedFileMismatch extends Schema.TaggedError<UploadedFileMismatch>()(
  "UploadedFileMismatch",
  messageField,
) {}

/** An idempotency key was already bound to different publication input. */
export class IdempotencyConflict extends Schema.TaggedError<IdempotencyConflict>()(
  "IdempotencyConflict",
  messageField,
) {}

/** The artifact's current version changed before the publication committed. */
export class PublishConflict extends Schema.TaggedError<PublishConflict>()(
  "PublishConflict",
  messageField,
) {}

/** The requested staged upload has already committed. */
export class UploadClosed extends Schema.TaggedError<UploadClosed>()(
  "UploadClosed",
  messageField,
) {}

/** The requested staged upload is no longer open for publication. */
export class UploadExpired extends Schema.TaggedError<UploadExpired>()(
  "UploadExpired",
  messageField,
) {}

/** The requested file slot does not exist in the staged upload. */
export class UploadFileNotFound extends Schema.TaggedError<UploadFileNotFound>()(
  "UploadFileNotFound",
  messageField,
) {}

/** A staged upload does not yet contain every verified file. */
export class UploadIncomplete extends Schema.TaggedError<UploadIncomplete>()(
  "UploadIncomplete",
  messageField,
) {}

/** The requested staged upload does not exist for the principal. */
export class UploadNotFound extends Schema.TaggedError<UploadNotFound>()(
  "UploadNotFound",
  messageField,
) {}

/** The requested artifact cannot be opened without an authorized session. */
export class ContentNotPublic extends Schema.TaggedError<ContentNotPublic>()(
  "ContentNotPublic",
  messageField,
) {}

/**
 * A presented link path cannot become a source binding. Messages never carry
 * the path itself, so surfaced or logged failures disclose no filesystem
 * layout.
 */
export class InvalidLinkPath extends Schema.TaggedError<InvalidLinkPath>()(
  "InvalidLinkPath",
  messageField,
) {}

/** A canonicalized link path resolves outside every configured link root. */
export class LinkPathOutsideRoots extends Schema.TaggedError<LinkPathOutsideRoots>()(
  "LinkPathOutsideRoots",
  messageField,
) {}

/** A canonicalized link path selects Artifact Server's own durable state. */
export class LinkPathProtected extends Schema.TaggedError<LinkPathProtected>()(
  "LinkPathProtected",
  messageField,
) {}

/** A linked source changed while its bytes were being read; retry the read. */
export class SourceDrifted extends Schema.TaggedError<SourceDrifted>()(
  "SourceDrifted",
  messageField,
) {}

/** A linked source file no longer exists at its bound canonical path. */
export class SourceMissing extends Schema.TaggedError<SourceMissing>()(
  "SourceMissing",
  messageField,
) {}

/** A linked source file exists but cannot be opened as the bound regular file. */
export class SourceUnreadable extends Schema.TaggedError<SourceUnreadable>()(
  "SourceUnreadable",
  messageField,
) {}

/** A deployment-gated capability is not available on this installation. */
export class CapabilityUnavailable extends Schema.TaggedError<CapabilityUnavailable>()(
  "CapabilityUnavailable",
  messageField,
) {}

/** An outbound repository operation failed unexpectedly. */
export class ArtifactRepositoryFailure extends Schema.TaggedError<ArtifactRepositoryFailure>()(
  "ArtifactRepositoryFailure",
  {
    cause: Schema.Defect(),
    operation: Schema.Literals([
      "assertPublicationSourceReady",
      "blockPublicLink",
      "listBlockedPublicLinks",
      "unblockPublicLink",
      "cancelAgentDispatch",
      "changeAccessSetting",
      "changeReviewMode",
      "changeRuntime",
      "changeTags",
      "claimAgentDispatch",
      "clearCommentThreads",
      "commitNewArtifact",
      "commitVersion",
      "createAgentDispatch",
      "createCommentReply",
      "createCommentThread",
      "createContentBootstrap",
      "createPreviewLease",
      "createStagedUpload",
      "exchangeContentBootstrap",
      "linkedSource",
      "deleteCommentReply",
      "deleteCommentThread",
      "disconnectRegisteredAgent",
      "findAgentDispatch",
      "findArtifact",
      "findArtifactForAdministration",
      "countArtifactDocuments",
      "deleteArtifactDocument",
      "completeUploadedFile",
      "deleteExpiredPagePresence",
      "deleteExpiredPageQuestions",
      "discardPageQuestion",
      "endPageQuestion",
      "listPageQuestions",
      "openPageQuestion",
      "deleteUploadedFile",
      "findLastPageEvent",
      "listPageEvents",
      "listPagePresence",
      "renewPagePresence",
      "sendPageEvent",
      "findArtifactConsent",
      "findUploadedFile",
      "findUploadedFileReservation",
      "findArtifactDocument",
      "findArtifactDocumentUsage",
      "findArtifactVisitor",
      "measureArtifactCollections",
      "findArtifactRuntime",
      "findArtifactViewer",
      "findGitHistoryRepository",
      "findVersionRecord",
      "findCommentThread",
      "findRegisteredAgent",
      "findContentSession",
      "findCurrentVersion",
      "findIdempotentCommentReply",
      "findIdempotentCommentThread",
      "findIdempotentPublication",
      "findPreviewLease",
      "findStagedUpload",
      "findStagedUploadGrant",
      "findVersionContent",
      "deleteArtifact",
      "removeDeletedData",
      "readStorageUsage",
      "listAgentDispatches",
      "listArtifactActions",
      "listArtifactAcceptedVisitors",
      "listArtifactDocuments",
      "createFolder",
      "deleteFolder",
      "findArtifactOrigin",
      "findArtifactPlacement",
      "findArtifactTemplate",
      "findFolder",
      "listFolders",
      "listTemplates",
      "assignCommentMention",
      "listCommentMentions",
      "readCommentMentions",
      "saveCommentMentions",
      "claimCommentNotice",
      "listCommentNotices",
      "reportCommentNotice",
      "unwatchArtifact",
      "watchArtifact",
      "moveArtifact",
      "renameArtifact",
      "renameFolder",
      "setArtifactIcon",
      "setArtifactPin",
      "listUploadedFiles",
      "reserveUploadedFile",
      "setArtifactTemplate",
      "findPageReport",
      "savePageReport",
      "findStatistics",
      "findViewerActivity",
      "listStatistics",
      "listViewers",
      "recordPublicView",
      "listAiConnections",
      "recordAiConnection",
      "recordView",
      "setViewerActivity",
      "findAppearance",
      "findAppearanceLogo",
      "setAppearance",
      "setAppearanceLogo",
      "listDesignSystems",
      "setDesignSystem",
      "deleteGenerators",
      "findGenerator",
      "saveGenerator",
      "listArtifacts",
      "listCommentReplies",
      "listCommentThreads",
      "listArtifactVersions",
      "listPublicLinks",
      "listExpiredStagedUploads",
      "listRegisteredAgents",
      "markAgentDispatchDelivered",
      "markAgentDispatchFailed",
      "markStagedFileUploaded",
      "observeAgentDispatchAddressed",
      "recordArtifactConsent",
      "recordAgentActivity",
      "registerAgent",
      "removeExpiredStagedUpload",
      "applyArtifactDocumentBatch",
      "countArtifactDocumentWrites",
      "findArtifactDocumentBatch",
      "findArtifactLastRevision",
      "findInstallationDocumentBytes",
      "listChangedArtifactCollections",
      "findArtifactDocuments",
      "findArtifactDocumentUsage",
      "putArtifactDocument",
      "restoreVersion",
      "updateCommentReply",
      "updateCommentThread",
      "versionContainsPath",
      "createProject",
      "addProjectPerson",
      "changeProjectAccess",
      "countProjectPublicLinks",
      "findProjectEntry",
      "listProjectPeople",
      "removeProjectPerson",
      "estimateProjectGitHistory",
      "findProject",
      "listProjects",
      "readProjectGitHistorySetting",
      "readProjectGitHistoryProgress",
      "renameProject",
      "setProjectArchive",
      "storeProjectGitHistorySetting",
    ]),
  },
) {}

/** An outbound installation-identity operation failed unexpectedly. */
export class IdentityRepositoryFailure extends Schema.TaggedError<IdentityRepositoryFailure>()(
  "IdentityRepositoryFailure",
  {
    cause: Schema.Defect(),
    operation: Schema.Literals([
      "activateMember",
      "admitMember",
      "bindExternalIdentity",
      "consumeLoginAttempt",
      "createApiKey",
      "createApplicationSession",
      "createLoginAttempt",
      "deactivateMember",
      "findActiveMemberByEmail",
      "findActiveMemberByExternalIdentity",
      "findMember",
      "findMemberByEmail",
      "findMemberByExternalIdentity",
      "findApiKey",
      "findApplicationSession",
      "hasMembers",
      "listApiKeys",
      "listMembers",
      "listSignedInMemberIds",
      "revokeApiKey",
      "revokeApplicationSession",
      "rotateApiKey",
      "updateMemberDisplayName",
      "updateMemberRole",
    ]),
  },
) {}

/** An outbound immutable-blob operation failed unexpectedly. */
export class BlobStorageFailure extends Schema.TaggedError<BlobStorageFailure>()(
  "BlobStorageFailure",
  {
    cause: Schema.Defect(),
    operation: Schema.Literals(["inspect", "open", "put", "remove"]),
  },
) {}

/** An outbound staging-storage operation failed unexpectedly. */
export class StagingStorageFailure extends Schema.TaggedError<StagingStorageFailure>()(
  "StagingStorageFailure",
  {
    cause: Schema.Defect(),
    operation: Schema.Literals(["open", "put", "remove"]),
  },
) {}

const artifactServerFailureSchema = Schema.Union([
  AgentDispatchNotFound,
  AgentNotFound,
  ArtifactNotFound,
  ArtifactMutationConflict,
  AuthenticationRequired,
  CommentNotFound,
  CommentResolved,
  DispatchStateConflict,
  InvalidComment,
  InvalidDispatch,
  IdentityAdmissionDenied,
  InteractiveLoginDenied,
  IdentityConflict,
  IdentityNotFound,
  IdentityProviderFailure,
  InteractiveLoginUnavailable,
  LoginAttemptRejected,
  AuthorizationDenied,
  ContentBootstrapRejected,
  ContentSessionRequired,
  InvalidArtifactName,
  InvalidProjectName,
  InvalidArtifactTags,
  InvalidRuntimeDeclaration,
  InvalidDocument,
  InvalidCapabilityRequest,
  ConsentRequired,
  DataAccessDenied,
  RuntimeNotDeclared,
  DocumentNotFound,
  DocumentConflict,
  DocumentWriteRejected,
  DataQuotaExceeded,
  DataRateLimited,
  DocumentTooLarge,
  FileRefused,
  FileTooLarge,
  InvalidIdempotencyKey,
  InvalidPagination,
  EmptyManifest,
  MissingManifestEntry,
  InvalidManifestFile,
  InvalidManifestPath,
  UploadedFileMismatch,
  IdempotencyConflict,
  PublishConflict,
  ProjectArchived,
  ProjectConflict,
  PublicLinkBlocked,
  ProjectNotFound,
  ProjectSelectionRequired,
  UploadClosed,
  UploadExpired,
  UploadFileNotFound,
  UploadIncomplete,
  UploadNotFound,
  VersionNotFound,
  FileNotFound,
  FileAlreadyExists,
  FolderNameTaken,
  FolderNotFound,
  InvalidArtifactIcon,
  InvalidFolderName,
  InvalidLogo,
  InvalidTemplateDescription,
  TemplateNotFound,
  LibraryLimitReached,
  WatchLimitReached,
  FileNotEditable,
  InvalidFileInput,
  TextNotFound,
  TextNotUnique,
  ContentNotPublic,
  InvalidLinkPath,
  LinkPathOutsideRoots,
  LinkPathProtected,
  SourceDrifted,
  SourceMissing,
  SourceUnreadable,
  CapabilityUnavailable,
  ArtifactRepositoryFailure,
  IdentityRepositoryFailure,
  BlobStorageFailure,
  StagingStorageFailure,
]);

/** Every expected product or outbound-adapter failure handled by an entry point. */
export type ArtifactServerFailure = typeof artifactServerFailureSchema.Type;

const failureGuard = Schema.is(artifactServerFailureSchema);

/** Determine whether an unknown boundary failure is an Artifact Server failure value. */
export function isArtifactServerFailure(
  input: Error,
): input is ArtifactServerFailure {
  return failureGuard(input);
}
