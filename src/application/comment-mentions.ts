import {Context, DateTime, Effect, Layer} from "effect";

import {
  type AgentDispatchFailure,
  AgentDispatchService,
} from "./agent-dispatch.js";
import type {ApplicationClock} from "./application-clock.js";
import {ArtifactVisibilityService, type VisibleArtifact} from "./artifact-visibility.js";
import {
  type AuthorizationOperations,
  AuthorizationService,
} from "./authorization.js";
import {ProjectManagementService} from "./project-management.js";
import {searchable} from "./searchable-text.js";
import {managesAsHolder} from "../core/artifact-visibility.js";
import {
  agentMentionNames,
  agentMentionWaitMilliseconds,
  type ArtifactMention,
  type CommentMentionRepository,
  maximumCommentMentions,
  type MemberMentions,
  type MentionableAgentName,
  mentionableAgentNames,
  mentionAuthors,
  mentionKinds,
  mentionPattern,
  type NewMention,
  type WaitingMention,
} from "../core/comment-mention.js";
import {
  type ArtifactNotFound,
  type ArtifactRepositoryFailure,
  AuthorizationDenied,
  type IdentityRepositoryFailure,
  InvalidComment,
} from "../core/errors.js";
import {isDirectHumanPrincipal, type Principal} from "../core/identity.js";
import {
  type InstallationMember,
  memberStatuses,
} from "../core/installation-identity.js";
import {accessSettings} from "../core/model.js";

/** The most members that one search for a mention returns. */
export const maximumMentionCandidates = 10;

/** The most waiting mentions that an agent reads in one list. */
export const maximumWaitingMentions = 100;

/** One mention that a person selected for a comment. */
export type MentionInput =
  | {
    readonly kind: typeof mentionKinds.agent;
    readonly name: MentionableAgentName;
  }
  | {readonly kind: typeof mentionKinds.member; readonly memberId: string};

/** The caller and one artifact. */
export interface ArtifactMentionsCommand {
  readonly artifactId: string;
  readonly principal: Principal;
  readonly projectId: string | null;
}

/** Input for the check of the mentions of one comment before its storage. */
export interface PrepareMentionsCommand {
  readonly artifact: VisibleArtifact;
  readonly body: string;
  readonly mentions: readonly MentionInput[];
  readonly principal: Principal;
}

/** Input for the storage of the mentions of one stored comment. */
export interface SaveMentionsCommand {
  readonly artifactId: string;
  readonly commentId: string;
  readonly mentions: readonly NewMention[];
  readonly threadId: string;
}

/** One member that a comment can mention. The email tells equal names apart. */
export interface MemberCandidate {
  readonly email: string;
  readonly memberId: string;
  readonly name: string;
}

/** One name of an agent that a comment can mention. */
export interface AgentCandidate {
  /** The connected agent that answers to the name, or null if none does now. */
  readonly connectedAgent: string | null;
  readonly name: MentionableAgentName;
}

/** Who and what the caller can mention in a comment on one artifact. */
export interface MentionCandidates {
  readonly agents: readonly AgentCandidate[];
  readonly members: readonly MemberCandidate[];
}

/** What happened to a comment that mentions an agent. */
export const agentMentionStates = {
  /** An agent answered in the thread before it got the comment from its inbox. */
  answered: "answered",
  claimed: "claimed",
  delivered: "delivered",
  expired: "expired",
  failed: "failed",
  waiting: "waiting",
} as const;

/** One mention in the comments of an artifact, for a reader of the artifact. */
export interface ArtifactMentionView extends NewMention {
  /** Null for a mention of a member. */
  readonly agent: {
    /** The agent that has the comment. Null while the comment waits. */
    readonly displayName: string | null;
    readonly state: (typeof agentMentionStates)[keyof typeof agentMentionStates];
  } | null;
  readonly commentId: string;
  readonly threadId: string;
}

/** Persistence that mentions need, as effects. */
export type CommentMentionStorage = {
  readonly [Operation in Exclude<keyof CommentMentionRepository, "assign">]: (
    ...input: Parameters<CommentMentionRepository[Operation]>
  ) => Effect.Effect<
    Awaited<ReturnType<CommentMentionRepository[Operation]>>,
    ArtifactRepositoryFailure
  >;
};

/** Dependencies used to construct the operations on mentions. */
export interface CommentMentionDependencies {
  readonly clock: ApplicationClock;
  readonly listMembers: Effect.Effect<
    readonly InstallationMember[],
    IdentityRepositoryFailure
  >;
  readonly storage: CommentMentionStorage;
}

/** Expected failures of the operations on mentions. */
export type CommentMentionFailure =
  | AgentDispatchFailure
  | ArtifactNotFound
  | IdentityRepositoryFailure
  | InvalidComment;

interface CommentMentionOperations {
  /**
   * Find who the caller can mention. The text is a part of a name, or the text
   * of a comment that starts with a complete name. An empty text finds the
   * first members.
   */
  readonly findCandidates: (
    command: ArtifactMentionsCommand & {readonly text: string},
  ) => Effect.Effect<MentionCandidates, CommentMentionFailure>;
  readonly listForArtifact: (
    command: ArtifactMentionsCommand,
  ) => Effect.Effect<readonly ArtifactMentionView[], CommentMentionFailure>;
  /**
   * Read the comments that mention the caller and the replies to its comments,
   * on artifacts it can read now.
   */
  readonly listOwn: (
    principal: Principal,
  ) => Effect.Effect<MemberMentions, CommentMentionFailure>;
  /** Mark one comment that mentions the caller as read, or all of them. */
  readonly markOwnRead: (
    command: {readonly commentId: string | null; readonly principal: Principal},
  ) => Effect.Effect<MemberMentions, CommentMentionFailure>;
  /** List the mentions that wait for an agent with the key of the caller. */
  readonly listWaiting: (
    command: {
      /** Null for each name, before the agent told its own name. */
      readonly agent: Parameters<typeof agentMentionNames>[0] | null;
      readonly principal: Principal;
    },
  ) => Effect.Effect<readonly WaitingMention[], CommentMentionFailure>;
  /** Check that the caller can address each mention, and give it its label. */
  readonly prepare: (
    command: PrepareMentionsCommand,
  ) => Effect.Effect<
    readonly NewMention[],
    | ArtifactRepositoryFailure
    | AuthorizationDenied
    | IdentityRepositoryFailure
    | InvalidComment
  >;
  /** Make these the mentions of a stored comment. A repeated call is safe. */
  readonly save: (
    command: SaveMentionsCommand,
  ) => Effect.Effect<void, ArtifactRepositoryFailure>;
}

/** Owns who and what a comment mentions, and who learns about it. */
export class CommentMentionService extends Context.Service<
  CommentMentionService,
  CommentMentionOperations
>()("artifact-server/application/CommentMentionService") {
  /** Construct the operations over deployment-neutral persistence. */
  static readonly layer = (
    dependencies: CommentMentionDependencies,
  ): Layer.Layer<
    CommentMentionService,
    never,
    | AgentDispatchService
    | ArtifactVisibilityService
    | AuthorizationService
    | ProjectManagementService
  > =>
    Layer.effect(
      CommentMentionService,
      Effect.gen(function*() {
        return makeCommentMentionService(
          dependencies,
          yield* AuthorizationService,
          yield* ProjectManagementService,
          yield* ArtifactVisibilityService,
          yield* AgentDispatchService,
        );
      }),
    );
}

function makeCommentMentionService(
  {clock, listMembers, storage}: CommentMentionDependencies,
  authorization: AuthorizationOperations,
  projects: ProjectManagementService["Service"],
  visibility: ArtifactVisibilityService["Service"],
  dispatches: AgentDispatchService["Service"],
): CommentMentionOperations {
  const now = Effect.map(clock.now, DateTime.formatIso);

  const requireArtifact = Effect.fnUntraced(
    function*({artifactId, principal, projectId}: ArtifactMentionsCommand) {
      const project = projectId === null
        ? yield* projects.resolveActiveProject({principal, projectId})
        : yield* projects.getProject({principal, projectId});
      yield* authorization.requireCommentRead(principal);
      return yield* visibility.requireArtifact(principal, project.id, artifactId);
    },
  );

  /** The other active members who can open the artifact now. */
  const readers = Effect.fnUntraced(
    function*(artifact: VisibleArtifact, principal: Principal) {
      const [members, mayEnter] = yield* Effect.all([
        listMembers,
        visibility.projectVisitors(artifact.projectId),
      ], {concurrency: 2});
      return members.filter((member) =>
        member.id !== principal.id && member.status === memberStatuses.active &&
        mayEnter(member) && (
          artifact.accessSetting !== accessSettings.restricted ||
          managesAsHolder({membership: member, principalId: member.id}, artifact)
        ));
    },
  );

  const findCandidates = Effect.fn("CommentMentionService.findCandidates")(
    function*(command: ArtifactMentionsCommand & {readonly text: string}) {
      const {principal} = command;
      const artifact = yield* requireArtifact(command);
      yield* authorization.requireCommentWrite(principal);
      const text = searchable(command.text);
      const members = (yield* readers(artifact, principal))
        .filter(({displayName, email}) => {
          const name = searchable(displayName);
          return name.includes(text) || searchable(email).includes(text) ||
            startsWithName(text, name);
        })
        .map(({displayName, email, id}): MemberCandidate =>
          ({email, memberId: id, name: displayName}))
        .toSorted((left, right) =>
          left.name.localeCompare(right.name) || left.email.localeCompare(right.email))
        .slice(0, maximumMentionCandidates);
      if (!isDirectHumanPrincipal(principal)) return {agents: [], members};
      const connected = (yield* dispatches.listAgents({principal}))
        .filter((agent) => agent.connected)
        .map(({agent}) => ({
          displayName: agent.displayName,
          names: agentMentionNames(agent),
        }));
      return {
        agents: mentionableAgentNames
          .filter((name) => name.startsWith(text) || startsWithName(text, name))
          .map((name): AgentCandidate => ({
            connectedAgent: connected.find(({names}) => names.includes(name))
              ?.displayName ?? null,
            name,
          })),
        members,
      };
    },
  );

  const prepare = Effect.fn("CommentMentionService.prepare")(
    function*({artifact, body, mentions, principal}: PrepareMentionsCommand) {
      if (mentions.length === 0) return [];
      if (mentions.length > maximumCommentMentions) {
        return yield* new InvalidComment({
          message: `A comment can mention at most ${maximumCommentMentions} people and agents.`,
        });
      }
      if (
        !isDirectHumanPrincipal(principal) &&
        mentions.some(({kind}) => kind === mentionKinds.agent)
      ) {
        // Without this rule, two agents could answer each other without an end.
        return yield* new AuthorizationDenied({
          message: "Only a person can mention an agent. An agent uses a key.",
        });
      }
      const members = mentions.some(({kind}) => kind === mentionKinds.member)
        ? yield* readers(artifact, principal)
        : [];
      const prepared = new Map<string, NewMention>();
      for (const mention of mentions) {
        const named = mention.kind === mentionKinds.agent
          ? {label: mention.name, target: mention.name}
          : memberTarget(members, mention.memberId);
        if (named === null) {
          return yield* new InvalidComment({
            message: "A comment can mention only another active member who can open the artifact.",
          });
        }
        // The readers of the comment see each person and agent that it calls.
        if (mentionPattern([named.label])?.test(body) !== true) {
          return yield* new InvalidComment({
            message: `The comment must contain @${named.label} to mention that name.`,
          });
        }
        prepared.set(`${mention.kind}:${named.target}`, {...named, kind: mention.kind});
      }
      return [...prepared.values()];
    },
  );

  const save = Effect.fn("CommentMentionService.save")(
    function*(command: SaveMentionsCommand) {
      yield* storage.save({...command, createdAt: yield* now});
    },
  );

  const listForArtifact = Effect.fn("CommentMentionService.listForArtifact")(
    function*(command: ArtifactMentionsCommand) {
      const artifact = yield* requireArtifact(command);
      const mentions = yield* storage.listForArtifact(artifact.id);
      const oldestWaiting = Date.parse(yield* now) - agentMentionWaitMilliseconds;
      return mentions.map((mention): ArtifactMentionView => ({
        agent: mention.kind === mentionKinds.agent
          ? agentState(mention, oldestWaiting)
          : null,
        commentId: mention.commentId,
        kind: mention.kind,
        label: mention.label,
        target: mention.target,
        threadId: mention.threadId,
      }));
    },
  );

  const listOwn = Effect.fn("CommentMentionService.listOwn")(
    function*(principal: Principal) {
      yield* authorization.requireCommentRead(principal);
      // An agent with a key of a person does not read for that person.
      if (!isDirectHumanPrincipal(principal)) return {items: [], unread: 0};
      return yield* storage.listForMember({
        memberId: principal.id,
        restrictedScope: visibility.listingScope(principal),
      });
    },
  );

  const markOwnRead = Effect.fn("CommentMentionService.markOwnRead")(
    function*(
      {commentId, principal}: {
        readonly commentId: string | null;
        readonly principal: Principal;
      },
    ) {
      yield* authorization.requireCommentRead(principal);
      if (isDirectHumanPrincipal(principal)) {
        yield* storage.markRead({
          commentId,
          memberId: principal.id,
          readAt: yield* now,
        });
      }
      return yield* listOwn(principal);
    },
  );

  const listWaiting = Effect.fn("CommentMentionService.listWaiting")(
    function*(
      {agent, principal}: Parameters<CommentMentionOperations["listWaiting"]>[0],
    ) {
      yield* authorization.requireAgentConnection(principal);
      return yield* storage.listWaiting({
        ...mentionAuthors({principalId: principal.id, principalKind: principal.kind}),
        idleAgentId: null,
        limit: maximumWaitingMentions,
        names: agent === null ? mentionableAgentNames : agentMentionNames(agent),
        now: yield* now,
        restrictedScope: visibility.listingScope(principal),
      });
    },
  );

  return CommentMentionService.of({
    findCandidates,
    listForArtifact,
    listOwn,
    listWaiting,
    markOwnRead,
    prepare,
    save,
  });
}

function startsWithName(text: string, name: string): boolean {
  return name !== "" && text.startsWith(name) &&
    !/^[\p{L}\p{N}_]/u.test(text.slice(name.length));
}

function agentState(
  {answered, createdAt, dispatch}: ArtifactMention,
  oldestWaiting: number,
): ArtifactMentionView["agent"] {
  if (dispatch === null || dispatch.failureReason === "agent_unavailable") {
    return {
      displayName: null,
      state: answered
        ? agentMentionStates.answered
        : Date.parse(createdAt) < oldestWaiting
        ? agentMentionStates.expired
        : agentMentionStates.waiting,
    };
  }
  return {
    displayName: dispatch.agentDisplayName,
    state: mentionStateOfDispatch[dispatch.state],
  };
}

const mentionStateOfDispatch = {
  addressed: agentMentionStates.delivered,
  canceled: agentMentionStates.failed,
  claimed: agentMentionStates.claimed,
  delivered: agentMentionStates.delivered,
  failed: agentMentionStates.failed,
  queued: agentMentionStates.claimed,
} as const;

function memberTarget(
  members: readonly InstallationMember[],
  memberId: string,
): Pick<NewMention, "label" | "target"> | null {
  const member = members.find(({id}) => id === memberId);
  return member === undefined
    ? null
    : {label: member.displayName.trim(), target: member.id};
}
