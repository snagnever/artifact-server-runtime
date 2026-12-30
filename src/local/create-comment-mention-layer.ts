import {DateTime, Effect} from "effect";

import {CommentMentionService} from "../application/comment-mentions.js";
import {ArtifactRepositoryFailure, IdentityRepositoryFailure} from "../core/errors.js";
import type {IdentityRepository} from "../core/identity-ports.js";
import type {AgentDispatchRepository, Clock} from "../core/ports.js";

/** Concrete adapters behind the mentions in comments. */
export interface CommentMentionAdapters {
  readonly clock: Clock;
  readonly dispatches: Pick<AgentDispatchRepository, "commentMentions">;
  readonly identityRepository: Pick<IdentityRepository, "listMembers">;
  readonly installationId: string;
}

/** Build the mention service over the selected persistence adapters. */
export function createCommentMentionLayer(
  {clock, dispatches, identityRepository, installationId}: CommentMentionAdapters,
): ReturnType<typeof CommentMentionService.layer> {
  const mentions = dispatches.commentMentions;
  return CommentMentionService.layer({
    clock: {now: Effect.sync(() => DateTime.makeUnsafe(clock.now()))},
    listMembers: Effect.tryPromise({
      try: () => identityRepository.listMembers(installationId),
      catch: (cause) =>
        new IdentityRepositoryFailure({cause, operation: "listMembers"}),
    }),
    storage: {
      listForArtifact: (artifactId) =>
        stored("listCommentMentions", () => mentions.listForArtifact(artifactId)),
      listForMember: (command) =>
        stored("listCommentMentions", () => mentions.listForMember(command)),
      listWaiting: (filter) =>
        stored("listCommentMentions", () => mentions.listWaiting(filter)),
      markRead: (command) =>
        stored("readCommentMentions", () => mentions.markRead(command)),
      save: (command) =>
        stored("saveCommentMentions", () => mentions.save(command)),
    },
  });
}

const stored = <Value>(
  operation: ArtifactRepositoryFailure["operation"],
  run: () => Promise<Value>,
) => Effect.tryPromise({
  try: run,
  catch: (cause) => new ArtifactRepositoryFailure({cause, operation}),
});
