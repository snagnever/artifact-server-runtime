import {
  type ArtifactServerFailure,
  type DocumentWriteRejected,
  errorCodes,
} from "../core/errors.js";

/** Stable protocol-safe projection shared by HTTP and MCP adapters. */
export function artifactServerFailureResponse(failure: ArtifactServerFailure) {
  // One write of a batch fails with the code of the same single write.
  return failure._tag === "DocumentWriteRejected"
    ? {
      ...singleFailureResponse(failure.reason),
      index: failure.index,
      message: failure.message,
      retryAfterSeconds: null,
    }
    : {
      ...singleFailureResponse(failure),
      index: null,
      retryAfterSeconds: failure._tag === "DataRateLimited"
        ? failure.retryAfterSeconds
        : null,
    };
}

/** The part of a failure that a client receives. */
export function failureDetails(
  {code, index, message, retryAfterSeconds}:
    ReturnType<typeof artifactServerFailureResponse>,
) {
  if (index !== null) return {code, index, message};
  return retryAfterSeconds === null
    ? {code, message}
    : {code, message, retryAfterSeconds};
}

function singleFailureResponse(
  failure: Exclude<ArtifactServerFailure, DocumentWriteRejected>,
) {
  switch (failure._tag) {
    case "AgentNotFound":
      return {code: errorCodes.agentNotFound, message: failure.message, status: 404};
    case "AgentDispatchNotFound":
      return {code: errorCodes.dispatchNotFound, message: failure.message, status: 404};
    case "InvalidDispatch":
      return {code: errorCodes.invalidDispatch, message: failure.message, status: 422};
    case "DispatchStateConflict":
      return {code: errorCodes.dispatchStateConflict, message: failure.message, status: 409};
    case "ArtifactNotFound":
      return {code: errorCodes.artifactNotFound, message: failure.message, status: 404};
    case "ArtifactMutationConflict":
      return {code: errorCodes.artifactMutationConflict, message: failure.message, status: 409};
    case "AuthenticationRequired":
      return {code: errorCodes.authenticationRequired, message: failure.message, status: 401};
    case "IdentityAdmissionDenied":
    case "InteractiveLoginDenied":
      return {code: errorCodes.identityAdmissionDenied, message: failure.message, status: 403};
    case "IdentityConflict":
      return {code: errorCodes.identityConflict, message: failure.message, status: 409};
    case "IdentityNotFound":
      return {code: errorCodes.identityNotFound, message: failure.message, status: 404};
    case "IdentityProviderFailure":
      return {code: errorCodes.identityProviderFailure, message: failure.message, status: 502};
    case "InteractiveLoginUnavailable":
      return {code: errorCodes.interactiveLoginUnavailable, message: failure.message, status: 404};
    case "LoginAttemptRejected":
      return {code: errorCodes.authenticationRequired, message: failure.message, status: 401};
    case "AuthorizationDenied":
      return {code: errorCodes.authorizationDenied, message: failure.message, status: 403};
    case "CommentNotFound":
      return {code: errorCodes.commentNotFound, message: failure.message, status: 404};
    case "CommentResolved":
      return {code: errorCodes.commentResolved, message: failure.message, status: 409};
    case "InvalidComment":
      return {code: errorCodes.invalidComment, message: failure.message, status: 422};
    case "ContentBootstrapRejected":
      return {code: errorCodes.contentBootstrapRejected, message: failure.message, status: 401};
    case "ContentSessionRequired":
    case "ContentNotPublic":
      return {code: errorCodes.contentNotPublic, message: failure.message, status: 401};
    case "InvalidArtifactName":
    case "InvalidProjectName":
    case "InvalidArtifactIcon":
    case "InvalidArtifactTags":
    case "InvalidIdempotencyKey":
    case "InvalidPagination":
    case "EmptyManifest":
    case "MissingManifestEntry":
    case "InvalidManifestFile":
    case "InvalidFileInput":
    case "InvalidFolderName":
    case "InvalidLogo":
    case "InvalidTemplateDescription":
    case "UploadedFileMismatch":
      return {code: errorCodes.invalidInput, message: failure.message, status: 422};
    case "InvalidRuntimeDeclaration":
      return {code: errorCodes.invalidRuntimeDeclaration, message: failure.message, status: 400};
    case "InvalidDocument":
      return {code: errorCodes.invalidDocument, message: failure.message, status: 400};
    case "InvalidCapabilityRequest":
      return {code: errorCodes.invalidCapabilityRequest, message: failure.message, status: 400};
    case "ConsentRequired":
      return {code: errorCodes.consentRequired, message: failure.message, status: 403};
    case "DataAccessDenied":
      return {code: errorCodes.dataAccessDenied, message: failure.message, status: 403};
    case "RuntimeNotDeclared":
      return {code: errorCodes.runtimeNotDeclared, message: failure.message, status: 404};
    case "DocumentNotFound":
      return {code: errorCodes.documentNotFound, message: failure.message, status: 404};
    case "DocumentConflict":
      return {code: errorCodes.documentConflict, message: failure.message, status: 409};
    case "DataQuotaExceeded":
      return {code: errorCodes.dataQuotaExceeded, message: failure.message, status: 409};
    case "DataRateLimited":
      return {code: errorCodes.dataRateLimited, message: failure.message, status: 429};
    case "DocumentTooLarge":
      return {code: errorCodes.documentTooLarge, message: failure.message, status: 413};
    case "FileRefused":
      return {code: errorCodes.fileRefused, message: failure.message, status: 422};
    case "FileTooLarge":
      return {code: errorCodes.fileTooLarge, message: failure.message, status: 413};
    case "InvalidManifestPath":
      return {code: errorCodes.invalidManifestPath, message: failure.message, status: 422};
    case "IdempotencyConflict":
      return {code: errorCodes.idempotencyConflict, message: failure.message, status: 409};
    case "PublicLinkBlocked":
      return {code: errorCodes.publicLinkBlocked, message: failure.message, status: 403};
    case "PublishConflict":
      return {code: errorCodes.publishConflict, message: failure.message, status: 409};
    case "ProjectArchived":
      return {code: errorCodes.projectArchived, message: failure.message, status: 409};
    case "ProjectConflict":
      return {code: errorCodes.projectConflict, message: failure.message, status: 409};
    case "ProjectNotFound":
      return {code: errorCodes.projectNotFound, message: failure.message, status: 404};
    case "ProjectSelectionRequired":
      return {
        code: errorCodes.projectSelectionRequired,
        message: failure.message,
        status: 409,
      };
    case "UploadClosed":
      return {code: errorCodes.uploadClosed, message: failure.message, status: 409};
    case "UploadExpired":
      return {code: errorCodes.uploadExpired, message: failure.message, status: 410};
    case "UploadFileNotFound":
      return {code: errorCodes.uploadFileNotFound, message: failure.message, status: 404};
    case "UploadIncomplete":
      return {code: errorCodes.uploadIncomplete, message: failure.message, status: 409};
    case "UploadNotFound":
      return {code: errorCodes.uploadNotFound, message: failure.message, status: 404};
    case "VersionNotFound":
      return {code: errorCodes.versionNotFound, message: failure.message, status: 404};
    case "FileNotFound":
      return {code: errorCodes.fileNotFound, message: failure.message, status: 404};
    case "TemplateNotFound":
      return {code: errorCodes.templateNotFound, message: failure.message, status: 404};
    case "FolderNotFound":
      return {code: errorCodes.folderNotFound, message: failure.message, status: 404};
    case "FolderNameTaken":
      return {code: errorCodes.folderAlreadyExists, message: failure.message, status: 409};
    case "LibraryLimitReached":
      return {code: errorCodes.libraryLimitReached, message: failure.message, status: 409};
    case "WatchLimitReached":
      return {code: errorCodes.watchLimitReached, message: failure.message, status: 409};
    case "FileAlreadyExists":
      return {code: errorCodes.fileAlreadyExists, message: failure.message, status: 409};
    case "FileNotEditable":
      return {code: errorCodes.fileNotEditable, message: failure.message, status: 422};
    case "TextNotFound":
      return {code: errorCodes.textNotFound, message: failure.message, status: 409};
    case "TextNotUnique":
      return {code: errorCodes.textNotUnique, message: failure.message, status: 409};
    case "InvalidLinkPath":
      return {code: errorCodes.invalidLinkPath, message: failure.message, status: 422};
    case "LinkPathOutsideRoots":
      return {code: errorCodes.linkPathOutsideRoots, message: failure.message, status: 403};
    case "LinkPathProtected":
      return {code: errorCodes.linkPathProtected, message: failure.message, status: 403};
    case "SourceDrifted":
      return {code: errorCodes.sourceDrifted, message: failure.message, status: 409};
    case "SourceMissing":
      return {code: errorCodes.sourceMissing, message: failure.message, status: 409};
    case "SourceUnreadable":
      return {code: errorCodes.sourceUnreadable, message: failure.message, status: 409};
    case "CapabilityUnavailable":
      return {
        code: errorCodes.capabilityUnavailable,
        message: failure.message,
        status: 501,
      };
    case "ArtifactRepositoryFailure":
    case "IdentityRepositoryFailure":
    case "BlobStorageFailure":
    case "StagingStorageFailure":
      return {
        code: "INTERNAL_ERROR" as const,
        message: "The server could not complete the request.",
        status: 500,
      };
  }
  return casesHandled(failure);
}

function casesHandled(value: never): never {
  throw new Error(`Unhandled Artifact Server failure: ${String(value)}`);
}
