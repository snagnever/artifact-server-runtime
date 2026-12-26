import {Clock, Effect} from "effect";

import {
  type ArtifactDataFailure,
  ArtifactDataService,
  type DocumentChanges,
  type ListChangesCommand,
} from "./artifact-data.js";
import type {ArtifactRepositoryFailure} from "../core/errors.js";
import type {Principal} from "../core/identity.js";

/** The longest time that a request can wait for a change. */
export const maximumChangeWaitSeconds = 25;

/** How often a request that waits reads the revision of its artifact. */
const revisionReadMilliseconds = 1_000;

/** How a request waits for a change. */
export interface ChangeWait<Failure, Services> {
  /** Check the credential again, and return its current principal. */
  readonly authenticate: Effect.Effect<Principal, Failure, Services>;
  /** False ends the wait early, for example if the client is gone. */
  readonly mayWait: () => boolean;
  readonly seconds: number;
}

/**
 * List the changes that the caller can read, and wait for one if there is none.
 *
 * After each wait, the credential and the access rules apply again. Thus a
 * caller who lost the session or the access gets the failure for that state and
 * no change. A change that the caller cannot read does not end the wait.
 */
export const watchChanges = Effect.fn("watchChanges")(function*<Failure, Services>(
  command: ListChangesCommand,
  {authenticate, mayWait, seconds}: ChangeWait<Failure, Services>,
): Effect.fn.Return<
  DocumentChanges,
  ArtifactDataFailure | Failure,
  ArtifactDataService | Services
> {
  const data = yield* ArtifactDataService;
  const endsAt = (yield* Clock.currentTimeMillis) + seconds * 1000;
  let changes = yield* data.listChanges(command);
  while (
    changes.collections?.length === 0 && mayWait() &&
    endsAt > (yield* Clock.currentTimeMillis)
  ) {
    yield* awaitRevision(command.artifactId, changes.revision, mayWait, endsAt);
    changes = yield* data.listChanges({
      ...command,
      after: changes.revision,
      principal: yield* authenticate,
    });
  }
  return changes;
});

/** Wait until the revision is another one, or until the wait must end. */
const awaitRevision = Effect.fnUntraced(function*(
  artifactId: string,
  revision: number,
  mayWait: () => boolean,
  endsAt: number,
): Effect.fn.Return<void, ArtifactRepositoryFailure, ArtifactDataService> {
  const data = yield* ArtifactDataService;
  let current: number | null = revision;
  while (current === revision && mayWait()) {
    const remaining = endsAt - (yield* Clock.currentTimeMillis);
    if (remaining <= 0) return;
    yield* Effect.sleep(Math.min(remaining, revisionReadMilliseconds));
    current = yield* data.findLastRevision(artifactId);
  }
});
