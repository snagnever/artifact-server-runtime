import {Effect} from "effect";

import {
  type ConsentState,
  consentStates,
  type VisitorConsent,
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
) => Effect.Effect<VisitorConsent | null, ArtifactRepositoryFailure>;

/** The consent of one caller, with the caller's own ID for the artifact. */
export interface CallerConsent {
  /** Whether the person also accepted that the page gets the email address. */
  readonly emailGranted: boolean;
  readonly state: ConsentState;
  /** Null until the person answers a declaration in a browser session. */
  readonly visitorId: string | null;
}

/**
 * Compare the last answer of a caller with the current declaration.
 *
 * A page acts only through a browser session, so an API key needs no consent.
 */
export const readCallerConsent = Effect.fnUntraced(function*(
  findConsent: FindDocumentConsent,
  principal: Principal,
  {artifactId, declarationHash}: ArtifactRuntime,
): Effect.fn.Return<CallerConsent, ArtifactRepositoryFailure> {
  if (declarationHash === null || !isInteractiveSessionPrincipal(principal)) {
    return {emailGranted: false, state: consentStates.notRequired, visitorId: null};
  }
  const answer = yield* findConsent(artifactId, principal.id);
  const visitorId = answer?.visitorId ?? null;
  if (answer?.declarationHash !== declarationHash) {
    return {emailGranted: false, state: consentStates.required, visitorId};
  }
  return {
    emailGranted: answer.granted && answer.emailGranted,
    state: answer.granted ? consentStates.granted : consentStates.refused,
    visitorId,
  };
});
