import {isArtifactServerFailure} from "../core/errors.js";
import {
  artifactServerFailureResponse,
  failureDetails,
} from "../http/artifact-http-failure.js";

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

/**
 * A successful result. The text always holds the complete JSON value, because
 * some clients, such as OpenCode, do not give structured content to the model.
 * A summary comes before it as its own text item.
 */
export function successResult<Value extends object>(value: Value, summary?: string) {
  const texts = summary === undefined
    ? [JSON.stringify(value)]
    : [summary, JSON.stringify(value)];
  return {
    content: texts.map((text) => ({text, type: "text" as const})),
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
        return failureDetails(artifactServerFailureResponse(cause));
    }
  }
  return {
    code: "INTERNAL_ERROR",
    message: "The server could not complete the request.",
  };
}
