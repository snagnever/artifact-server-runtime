import {DateTime, Effect} from "effect";

import {PageQuestionService} from "../application/page-questions.js";
import {ArtifactRepositoryFailure, IdentityRepositoryFailure} from "../core/errors.js";
import type {IdentityRepository} from "../core/identity-ports.js";
import type {AgentDispatchRepository, Clock} from "../core/ports.js";

/** Concrete adapters behind the questions of pages. */
export interface PageQuestionAdapters {
  readonly clock: Clock;
  readonly dispatches: AgentDispatchRepository;
  readonly identityRepository: IdentityRepository;
  readonly installationId: string;
}

/** Build the question service over the selected persistence adapters. */
export function createPageQuestionLayer(
  {clock, dispatches, identityRepository, installationId}: PageQuestionAdapters,
): ReturnType<typeof PageQuestionService.layer> {
  const questions = dispatches.pageQuestions;
  return PageQuestionService.layer({
    clock: {now: Effect.sync(() => DateTime.makeUnsafe(clock.now()))},
    countMembers: Effect.tryPromise({
      try: async () => (await identityRepository.listMembers(installationId)).length,
      catch: (cause) => new IdentityRepositoryFailure({cause, operation: "listMembers"}),
    }),
    repository: {
      deleteExpired: (now) => storageEffect(
        "deleteExpiredPageQuestions",
        () => questions.deleteExpired(now),
      ),
      discard: (id) => storageEffect("discardPageQuestion", () => questions.discard(id)),
      end: (command) => storageEffect("endPageQuestion", () => questions.end(command)),
      list: (owner, now) => storageEffect(
        "listPageQuestions",
        () => questions.list(owner, now),
      ),
      open: (command, limits) => storageEffect(
        "openPageQuestion",
        () => questions.open(command, limits),
      ),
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
