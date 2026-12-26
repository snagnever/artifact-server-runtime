import {isArtifactServerFailure} from "../core/errors.js";
import {artifactServerFailureResponse} from "../http/artifact-http-failure.js";

export const readOnlyAnnotations = {
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
  readOnlyHint: true,
} as const;

export const additiveWriteAnnotations = {
  destructiveHint: false,
  idempotentHint: false,
  openWorldHint: false,
  readOnlyHint: false,
} as const;

export const idempotentWriteAnnotations = {
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
  readOnlyHint: false,
} as const;

export const destructiveWriteAnnotations = {
  destructiveHint: true,
  idempotentHint: true,
  openWorldHint: false,
  readOnlyHint: false,
} as const;

/** Run one tool and project its value or its failure. */
export async function toolResult<Value extends object>(
  operation: () => Promise<Value>,
  summary?: (value: Value) => string,
) {
  try {
    const value = await operation();
    return successResult(value, summary?.(value));
  } catch (cause) {
    return failureResult(cause);
  }
}

/** A successful result; without a summary the text is the JSON value. */
export function successResult<Value extends object>(value: Value, summary?: string) {
  return {
    content: [{
      text: summary ?? JSON.stringify(value),
      type: "text" as const,
    }],
    structuredContent: value,
  };
}

/** A failed result with a stable error code. */
export function failureResult(cause: unknown) {
  const failure = errorProjection(cause);
  return {
    content: [{text: `${failure.code}: ${failure.message}`, type: "text" as const}],
    isError: true,
    structuredContent: {error: failure},
  };
}

function errorProjection(cause: unknown) {
  if (cause instanceof Error && isArtifactServerFailure(cause)) {
    switch (cause._tag) {
      case "ArtifactRepositoryFailure":
      case "BlobStorageFailure":
      case "IdentityProviderFailure":
      case "IdentityRepositoryFailure":
      case "StagingStorageFailure":
        return {
          code: "INTERNAL_ERROR",
          message: "The server could not complete the request.",
        };
      default:
        const response = artifactServerFailureResponse(cause);
        return {code: response.code, message: response.message};
    }
  }
  return {
    code: "INTERNAL_ERROR",
    message: "The server could not complete the request.",
  };
}
