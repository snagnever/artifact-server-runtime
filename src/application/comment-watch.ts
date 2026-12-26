import {Context, DateTime, Effect, Layer} from "effect";

import {
  type ClaimedNotice,
  type CommentWatchRepository,
  maximumWatchedArtifacts,
  type NoticeMailbox,
  type WaitingNotice,
} from "../core/comment-watch.js";
import {
  AgentNotFound,
  type ArtifactNotFound,
  type ArtifactRepositoryFailure,
  WatchLimitReached,
} from "../core/errors.js";
import type {Principal} from "../core/identity.js";
import type {RegisteredAgentRecord} from "../core/model.js";
import type {IdGenerator} from "../core/ports.js";
import {agentDispatchLeaseMilliseconds} from "../core/publishing-limits.js";
import type {ApplicationClock} from "./application-clock.js";
import {ArtifactVisibilityService} from "./artifact-visibility.js";
import {
  type AuthorizationOperations,
  AuthorizationService,
} from "./authorization.js";
import {
  type ProjectManagementFailure,
  ProjectManagementService,
} from "./project-management.js";
import {makeVersionBases} from "./version-base.js";

/** The caller and its registered mailbox. */
export interface MailboxCommand {
  readonly agentId: string;
  readonly principal: Principal;
}

/** The caller and one artifact. */
export interface WatchedArtifactCommand {
  readonly artifactId: string;
  readonly principal: Principal;
  readonly projectId: string | null;
}

/** Input for the subscription of a mailbox to one artifact. */
export interface WatchArtifactCommand
  extends MailboxCommand, WatchedArtifactCommand {}

/** Persistence required by comment subscriptions, as effects. */
export type CommentWatchStorage = {
  readonly [Operation in keyof CommentWatchRepository]: (
    ...input: Parameters<CommentWatchRepository[Operation]>
  ) => Effect.Effect<
    Awaited<ReturnType<CommentWatchRepository[Operation]>>,
    ArtifactRepositoryFailure
  >;
};

/** Dependencies used to construct the subscription operations. */
export interface CommentWatchDependencies {
  readonly clock: ApplicationClock;
  readonly findAgent: (
    agentId: string,
  ) => Effect.Effect<RegisteredAgentRecord | null, ArtifactRepositoryFailure>;
  readonly ids: Pick<IdGenerator, "commentNoticeId">;
  readonly storage: CommentWatchStorage;
}

/** Expected failures of the subscription operations. */
export type CommentWatchFailure =
  | AgentNotFound
  | ArtifactNotFound
  | ProjectManagementFailure
  | WatchLimitReached;

interface CommentWatchOperations {
  /** Claim the oldest notice. Null if none waits, or during another claim. */
  readonly claimNotice: (
    command: MailboxCommand,
  ) => Effect.Effect<ClaimedNotice | null, CommentWatchFailure>;
  readonly holdsNotice: (
    command: MailboxCommand,
  ) => Effect.Effect<boolean, CommentWatchFailure>;
  readonly listNotices: (
    command: MailboxCommand,
  ) => Effect.Effect<readonly WaitingNotice[], CommentWatchFailure>;
  /** End the claim of a notice. False if the mailbox holds no such notice. */
  readonly reportNotice: (
    command: MailboxCommand & {readonly noticeId: string},
  ) => Effect.Effect<boolean, CommentWatchFailure>;
  /** Also works for an artifact that the caller cannot read now. */
  readonly unwatch: (
    command: Omit<WatchedArtifactCommand, "projectId">,
  ) => Effect.Effect<void, CommentWatchFailure>;
  readonly watch: (
    command: WatchArtifactCommand,
  ) => Effect.Effect<void, CommentWatchFailure>;
}

/** Tells the mailbox of an agent about new comments on watched artifacts. */
export class CommentWatchService extends Context.Service<
  CommentWatchService,
  CommentWatchOperations
>()("artifact-server/application/CommentWatchService") {
  /** Construct the operations over deployment-neutral persistence. */
  static readonly layer = (
    dependencies: CommentWatchDependencies,
  ): Layer.Layer<
    CommentWatchService,
    never,
    ArtifactVisibilityService | AuthorizationService | ProjectManagementService
  > =>
    Layer.effect(
      CommentWatchService,
      Effect.gen(function*() {
        return makeCommentWatchService(
          dependencies,
          yield* AuthorizationService,
          yield* ProjectManagementService,
          yield* ArtifactVisibilityService,
        );
      }),
    );
}

function makeCommentWatchService(
  {clock, findAgent, ids, storage}: CommentWatchDependencies,
  authorization: AuthorizationOperations,
  projects: ProjectManagementService["Service"],
  visibility: ArtifactVisibilityService["Service"],
): CommentWatchOperations {
  const {resolveProject} = makeVersionBases(authorization, projects, visibility);

  /** A mailbox acts only for the principal that registered it. */
  const requireMailbox = Effect.fn("CommentWatchService.requireMailbox")(
    function*({agentId, principal}: MailboxCommand): Effect.fn.Return<
      NoticeMailbox,
      CommentWatchFailure
    > {
      yield* authorization.requireAgentConnection(principal);
      const agent = yield* findAgent(agentId);
      if (agent === null || agent.principalId !== principal.id) {
        return yield* new AgentNotFound({
          message: "The registered agent does not exist.",
        });
      }
      return {
        agentId: agent.id,
        now: DateTime.formatIso(yield* clock.now),
        restrictedScope: visibility.listingScope(principal),
      };
    },
  );

  const claimNotice = Effect.fn("CommentWatchService.claimNotice")(
    function*(command: MailboxCommand) {
      const mailbox = yield* requireMailbox(command);
      yield* authorization.requireCommentRead(command.principal);
      return yield* storage.claimNotice({
        ...mailbox,
        leaseExpiresAt: DateTime.formatIso(
          DateTime.add(DateTime.makeUnsafe(mailbox.now), {
            milliseconds: agentDispatchLeaseMilliseconds,
          }),
        ),
        noticeId: ids.commentNoticeId(),
      });
    },
  );

  const holdsNotice = Effect.fn("CommentWatchService.holdsNotice")(
    function*(command: MailboxCommand) {
      return yield* storage.holdsNotice(yield* requireMailbox(command));
    },
  );

  const listNotices = Effect.fn("CommentWatchService.listNotices")(
    function*(command: MailboxCommand) {
      const mailbox = yield* requireMailbox(command);
      yield* authorization.requireCommentRead(command.principal);
      return yield* storage.listNotices(mailbox);
    },
  );

  const reportNotice = Effect.fn("CommentWatchService.reportNotice")(
    function*(command: MailboxCommand & {readonly noticeId: string}) {
      const {agentId} = yield* requireMailbox(command);
      return yield* storage.reportNotice({agentId, noticeId: command.noticeId});
    },
  );

  const unwatch = Effect.fn("CommentWatchService.unwatch")(
    function*({artifactId, principal}: Omit<WatchedArtifactCommand, "projectId">) {
      yield* authorization.requireAgentConnection(principal);
      yield* storage.unwatch(principal.id, artifactId);
    },
  );

  const watch = Effect.fn("CommentWatchService.watch")(
    function*(command: WatchArtifactCommand) {
      const {principal} = command;
      const mailbox = yield* requireMailbox(command);
      yield* authorization.requireCommentRead(principal);
      const project = yield* resolveProject(principal, command.projectId);
      const artifact = yield* visibility.requireArtifact(
        principal,
        project.id,
        command.artifactId,
      );
      const saved = yield* storage.watch({
        ...mailbox,
        artifactId: artifact.id,
        maximumWatches: maximumWatchedArtifacts,
      });
      if (!saved) {
        yield* new WatchLimitReached({
          message:
            `A mailbox can watch at most ${maximumWatchedArtifacts} artifacts. End a subscription with artifact_unwatch.`,
        });
      }
    },
  );

  return CommentWatchService.of({
    claimNotice,
    holdsNotice,
    listNotices,
    reportNotice,
    unwatch,
    watch,
  });
}
