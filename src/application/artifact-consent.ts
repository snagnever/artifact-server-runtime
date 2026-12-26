import {Effect} from "effect";

import {
  type ConsentState,
  consentStates,
  type DocumentConsent,
} from "../core/artifact-data.js";
import type {ArtifactRuntime} from "../core/artifact-runtime.js";
import type {ArtifactRepositoryFailure} from "../core/errors.js";
import {
  isInteractiveSessionPrincipal,
  type Principal,
} from "../core/identity.js";

/** Reads the stored answer of one person. */
export type FindDocumentConsent = (
  artifactId: string,
  principalId: string,
) => Effect.Effect<DocumentConsent | null, ArtifactRepositoryFailure>;

/**
 * Compare the last answer of a caller with the current declaration.
 *
 * A page acts only through a browser session, so an API key needs no consent.
 */
export const readConsentState = Effect.fnUntraced(function*(
  findConsent: FindDocumentConsent,
  principal: Principal,
  {artifactId, declarationHash}: ArtifactRuntime,
): Effect.fn.Return<ConsentState, ArtifactRepositoryFailure> {
  if (declarationHash === null || !isInteractiveSessionPrincipal(principal)) {
    return consentStates.notRequired;
  }
  const answer = yield* findConsent(artifactId, principal.id);
  if (answer?.declarationHash !== declarationHash) return consentStates.required;
  return answer.granted ? consentStates.granted : consentStates.refused;
});
