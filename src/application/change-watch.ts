import {Clock, Effect} from "effect";

import {
  type ArtifactDataFailure,
  ArtifactDataService,
  type DocumentChanges,
  type ListChangesCommand,
} from "./artifact-data.js";
import {
  type PagePresence,
  type PagePresenceFailure,
  PagePresenceService,
} from "./page-presence.js";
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

/** Selects the changes, and optionally the presence after a position. */
export interface WatchChangesCommand extends ListChangesCommand {
  /** Null reads no presence. An empty position starts at the last event. */
  readonly presenceCursor: string | null;
}

/** The changed collections, and the presence if the caller selected it. */
export interface WatchedChanges extends DocumentChanges {
  readonly presence: PagePresence | null;
}

/**
 * List the changes that the caller can read, and wait for one if there is none.
 *
 * After each wait, the credential and the access rules apply again. Thus a
 * caller who lost the session or the access gets the failure for that state and
 * no change. A change that the caller cannot read does not end the wait.
 */
export const watchChanges = Effect.fn("watchChanges")(function*<Failure, Services>(
  {presenceCursor, ...command}: WatchChangesCommand,
  {authenticate, mayWait, seconds}: ChangeWait<Failure, Services>,
): Effect.fn.Return<
  WatchedChanges,
  ArtifactDataFailure | Failure | PagePresenceFailure,
  ArtifactDataService | PagePresenceService | Services
> {
  const data = yield* ArtifactDataService;
  const presence = yield* PagePresenceService;
  const read = Effect.fnUntraced(function*(next: ListChangesCommand) {
    const changes = yield* data.listChanges(next);
    const watched: WatchedChanges = {
      ...changes,
      presence: presenceCursor === null
        ? null
        : yield* presence.read({...next, cursor: presenceCursor}),
    };
    return watched;
  });
  const endsAt = (yield* Clock.currentTimeMillis) + seconds * 1000;
  let changes = yield* read(command);
  while (
    changes.collections?.length === 0 && hasNoNews(changes.presence) && mayWait() &&
    endsAt > (yield* Clock.currentTimeMillis)
  ) {
    yield* awaitChange(
      command.artifactId,
      changes.revision,
      presenceCursor,
      mayWait,
      endsAt,
    );
    changes = yield* read({
      ...command,
      after: changes.revision,
      principal: yield* authenticate,
    });
  }
  return changes;
});

function hasNoNews(presence: PagePresence | null): boolean {
  return presence === null || (presence.people === null && presence.events.length === 0);
}

/** Wait until the revision or the presence is another one, or until the wait must end. */
const awaitChange = Effect.fnUntraced(function*(
  artifactId: string,
  revision: number,
  presenceCursor: string | null,
  mayWait: () => boolean,
  endsAt: number,
): Effect.fn.Return<
  void,
  ArtifactRepositoryFailure,
  ArtifactDataService | PagePresenceService
> {
  const data = yield* ArtifactDataService;
  const presence = yield* PagePresenceService;
  let changed = false;
  while (!changed && mayWait()) {
    const remaining = endsAt - (yield* Clock.currentTimeMillis);
    if (remaining <= 0) return;
    yield* Effect.sleep(Math.min(remaining, revisionReadMilliseconds));
    changed = (yield* data.findLastRevision(artifactId)) !== revision ||
      (presenceCursor !== null &&
        (yield* presence.hasChanged(artifactId, presenceCursor)));
  }
});
