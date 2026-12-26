import {DateTime, Effect} from "effect";

import {CommentWatchService} from "../application/comment-watch.js";
import {ArtifactRepositoryFailure} from "../core/errors.js";
import type {AgentDispatchRepository, Clock, IdGenerator} from "../core/ports.js";

/** Concrete adapters behind comment subscriptions. */
export interface CommentWatchAdapters {
  readonly clock: Clock;
  readonly dispatches: AgentDispatchRepository;
  readonly ids: IdGenerator;
  readonly installationId: string;
}

/** Build the subscription service over the selected persistence adapter. */
export function createCommentWatchLayer(
  {clock, dispatches, ids, installationId}: CommentWatchAdapters,
): ReturnType<typeof CommentWatchService.layer> {
  const watches = dispatches.commentWatches;
  return CommentWatchService.layer({
    clock: {now: Effect.sync(() => DateTime.makeUnsafe(clock.now()))},
    findAgent: (agentId) => storageEffect(
      "findRegisteredAgent",
      () => dispatches.findAgent(installationId, agentId),
    ),
    ids,
    storage: {
      claimNotice: (command) =>
        storageEffect("claimCommentNotice", () => watches.claimNotice(command)),
      holdsNotice: (mailbox) =>
        storageEffect("claimCommentNotice", () => watches.holdsNotice(mailbox)),
      listNotices: (mailbox) =>
        storageEffect("listCommentNotices", () => watches.listNotices(mailbox)),
      reportNotice: (command) =>
        storageEffect("reportCommentNotice", () => watches.reportNotice(command)),
      unwatch: (principalId, artifactId) => storageEffect(
        "unwatchArtifact",
        () => watches.unwatch(principalId, artifactId),
      ),
      watch: (command) =>
        storageEffect("watchArtifact", () => watches.watch(command)),
    },
  });
}

function storageEffect<Result>(
  operation: ArtifactRepositoryFailure["operation"],
  run: () => Promise<Result>,
): Effect.Effect<Result, ArtifactRepositoryFailure> {
  return Effect.tryPromise({
    try: run,
    catch: (cause) => new ArtifactRepositoryFailure({cause, operation}),
  });
}
