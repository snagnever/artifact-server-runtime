import {
  isDirectHumanPrincipal,
  type Principal,
  principalKinds,
} from "./identity.js";
import type {
  AgentDispatchState,
  CommentAuthor,
  CommentMentionContent,
  RegisteredAgentRecord,
} from "./model.js";
import type {RestrictedArtifactScope} from "./ports.js";

/** What a mention in a comment addresses. */
export const mentionKinds = {agent: "agent", member: "member"} as const;

/** One kind of mention. */
export type MentionKind = (typeof mentionKinds)[keyof typeof mentionKinds];

/** The name that each connected agent answers to. */
export const anyAgentName = "agent";

/** The names of agents that a comment can mention. */
export const mentionableAgentNames = [
  anyAgentName,
  "claude",
  "codex",
  "opencode",
  "pi",
] as const;

/** One name of an agent that a comment can mention. */
export type MentionableAgentName = (typeof mentionableAgentNames)[number];

/** The largest number of mentions in one comment. */
export const maximumCommentMentions = 20;

/** Milliseconds that a mention waits for an agent before nobody gets it. */
export const agentMentionWaitMilliseconds = 7 * 24 * 60 * 60 * 1_000;

/** The largest number of mentions that the list of a member returns. */
export const maximumListedMentions = 50;

/** The largest number of mentions that the read of an artifact returns. */
export const maximumArtifactMentions = 1_000;

/**
 * The names that an agent answers to. An agent chooses its display name, so the
 * words of that name count, and also its kind, which a bridge sets.
 */
export function agentMentionNames(
  {displayName, kind}: Pick<RegisteredAgentRecord, "displayName" | "kind">,
): readonly MentionableAgentName[] {
  const words = new Set(
    `${kind} ${displayName}`.toLowerCase().split(/[^\p{L}\p{N}]+/u),
  );
  return mentionableAgentNames.filter((name) =>
    name === anyAgentName || words.has(name));
}

/**
 * Whose mentions an agent can claim. An agent with a key of a person acts with
 * the access of that person, so nobody else can send it work. An agent with a
 * service key gets the mentions of each author but itself.
 */
export function mentionAuthors(
  {principalId, principalKind}: Pick<
    RegisteredAgentRecord,
    "principalId" | "principalKind"
  >,
): Pick<WaitingMentionFilter, "onlyAuthorId" | "otherThanAuthorId"> {
  return principalKind === principalKinds.human
    ? {onlyAuthorId: principalId, otherThanAuthorId: null}
    : {onlyAuthorId: null, otherThanAuthorId: principalId};
}

/** Find each place where a text names one of these labels after an at sign. */
export function mentionPattern(labels: readonly string[]): RegExp | null {
  const names = labels
    // The longest name first, so that "Ana Maria" does not match as "Ana".
    .toSorted((left, right) => right.length - left.length)
    .map((label) => label.replaceAll(/[$()*+.?[\\\]^{|}]/gu, String.raw`\$&`));
  return names.length === 0
    ? null
    : new RegExp(
      `(?<![\\p{L}\\p{N}_])@(${names.join("|")})(?![\\p{L}\\p{N}_])`,
      "giu",
    );
}

/** The address of one mention. */
export interface MentionTarget {
  readonly kind: MentionKind;
  /** The ID of a member, or one of {@link mentionableAgentNames}. */
  readonly target: string;
}

/** One mention to store with a comment. */
export interface NewMention extends MentionTarget {
  /**
   * The name in the comment, without the at sign. It is {@link answerLabel} when
   * the comment answers the member and does not contain the name.
   */
  readonly label: string;
}

/** The label of a member who gets a notice because a reply answers the member. */
export const answerLabel = "";

/** Why the list of a member has a comment. */
export const memberNoticeReasons = {mention: "mention", reply: "reply"} as const;

/** One reason why the list of a member has a comment. */
export type MemberNoticeReason =
  (typeof memberNoticeReasons)[keyof typeof memberNoticeReasons];

/**
 * Add the author of a thread to the people who learn about a reply. A mention of
 * the author is already a notice. A person gets no notice of an own reply, but an
 * agent with a key of the person can answer that person.
 */
export function withAnsweredAuthor(
  mentions: readonly NewMention[],
  author: CommentAuthor,
  principal: Principal,
): readonly NewMention[] {
  const {principalId: target, principalKind} = author;
  const own = isDirectHumanPrincipal(principal) && principal.id === target;
  const mentioned = mentions.some((mention) =>
    mention.kind === mentionKinds.member && mention.target === target);
  return principalKind !== principalKinds.human || own || mentioned
    ? mentions
    : [...mentions, {kind: mentionKinds.member, label: answerLabel, target}];
}

/** Values used to store the mentions of one comment. */
export interface SaveMentions {
  readonly artifactId: string;
  /** The ID of the reply, or of the thread for its first comment. */
  readonly commentId: string;
  readonly createdAt: string;
  readonly mentions: readonly NewMention[];
  readonly threadId: string;
}

/** One mention in the comments of an artifact, with the state of its dispatch. */
export interface ArtifactMention extends NewMention {
  /** Whether an agent answered in the thread after the mention. */
  readonly answered: boolean;
  readonly commentId: string;
  readonly createdAt: string;
  /** Null while no agent claimed the mention, and for a member. */
  readonly dispatch: {
    readonly agentDisplayName: string;
    readonly failureReason: string | null;
    readonly state: AgentDispatchState;
  } | null;
  readonly threadId: string;
}

/** The comment that has a mention, and its artifact. */
export interface MentionedComment {
  readonly artifactId: string;
  readonly artifactName: string;
  readonly author: CommentAuthor;
  readonly body: string;
  readonly commentId: string;
  readonly createdAt: string;
  readonly label: string;
  readonly projectId: string;
  readonly threadId: string;
  readonly versionId: string;
}

/** One comment that mentions a member, or one reply to a comment of the member. */
export interface MemberMention extends MentionedComment {
  readonly readAt: string | null;
  readonly reason: MemberNoticeReason;
}

/** The newest comments that mention a member or answer the member. */
export interface MemberMentions {
  readonly items: readonly MemberMention[];
  readonly unread: number;
}

/** One comment that mentions an agent and that no agent claimed. */
export interface WaitingMention extends MentionedComment {
  /** The stored anchor of the thread as JSON, or null. */
  readonly anchorJson: string | null;
  readonly path: string | null;
  readonly target: string;
  readonly versionNumber: number;
}

/** Selects the waiting mentions that one agent can claim. */
export interface WaitingMentionFilter {
  /** Set to find nothing while this agent holds a claimed dispatch. */
  readonly idleAgentId: string | null;
  readonly limit: number;
  readonly names: readonly string[];
  readonly now: string;
  /** Set for an agent with a key of a person, who alone can use it. */
  readonly onlyAuthorId: string | null;
  /** Set for an agent with a service key, which cannot mention itself. */
  readonly otherThanAuthorId: string | null;
  readonly restrictedScope: RestrictedArtifactScope;
}

/** Values used to give one waiting mention to an agent, as a queued dispatch. */
export interface AssignMention {
  readonly agentDisplayName: string;
  readonly agentId: string;
  readonly assignedAt: string;
  readonly content: CommentMentionContent;
  readonly dispatchId: string;
  readonly mention: Pick<
    WaitingMention,
    "author" | "commentId" | "projectId" | "target"
  >;
}

/** The member and what this member can read now. */
export interface MemberMentionScope {
  readonly memberId: string;
  readonly restrictedScope: RestrictedArtifactScope;
}

/** Stores who and what the comments of an installation mention. */
export interface CommentMentionRepository {
  /** False if another agent has the mention, or if its comment is gone. */
  assign(command: AssignMention): Promise<boolean>;
  listForArtifact(artifactId: string): Promise<readonly ArtifactMention[]>;
  listForMember(command: MemberMentionScope): Promise<MemberMentions>;
  /** List the waiting mentions, with the oldest first. */
  listWaiting(filter: WaitingMentionFilter): Promise<readonly WaitingMention[]>;
  /** Mark one mention of a member as read, or each one without a comment. */
  markRead(
    command: {
      readonly commentId: string | null;
      readonly memberId: string;
      readonly readAt: string;
    },
  ): Promise<void>;
  /**
   * Make these the mentions of a comment. A mention that stays keeps its state,
   * and a mention that an agent claimed stays. The author of the thread keeps the
   * notice of a reply. Nothing changes if the comment does not exist.
   */
  save(command: SaveMentions): Promise<void>;
}
