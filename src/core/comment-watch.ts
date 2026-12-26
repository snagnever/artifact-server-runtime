import type {RestrictedArtifactScope} from "./ports.js";

/** The largest number of artifacts that one mailbox can watch. */
export const maximumWatchedArtifacts = 100;

/** The largest number of comments that one notice names. */
export const maximumNoticeComments = 100;

/** One new comment: a thread, or a reply to a thread. */
export interface NoticeComment {
  readonly createdAt: string;
  /** Null for the comment that opened the thread. */
  readonly replyId: string | null;
  readonly threadId: string;
}

/** The new comments of one watched artifact that wait for the next claim. */
export interface WaitingNotice {
  readonly artifactId: string;
  readonly commentCount: number;
  /** When the oldest comment of the notice was made. */
  readonly createdAt: string;
  readonly moreComments: boolean;
  readonly projectId: string;
}

/** One notice that an agent claimed. */
export interface ClaimedNotice {
  readonly artifactId: string;
  readonly comments: readonly NoticeComment[];
  readonly id: string;
  /** Whether the artifact has more new comments than the notice names. */
  readonly moreComments: boolean;
  readonly projectId: string;
}

/** The mailbox of one agent, with what its principal can read now. */
export interface NoticeMailbox {
  readonly agentId: string;
  readonly now: string;
  readonly restrictedScope: RestrictedArtifactScope;
}

/** Values used to claim the oldest notice of a mailbox. */
export interface ClaimNotice extends NoticeMailbox {
  readonly leaseExpiresAt: string;
  readonly noticeId: string;
}

/** Values used to end the claim of one notice. */
export interface ReportNotice {
  readonly agentId: string;
  readonly noticeId: string;
}

/** Values used to subscribe a mailbox to the comments of one artifact. */
export interface WatchArtifact extends NoticeMailbox {
  readonly artifactId: string;
  readonly maximumWatches: number;
}

/**
 * Persistent subscriptions of agent mailboxes to artifact comments.
 *
 * The comment storage adds each new comment to the notices, in the transaction
 * of the comment. Each operation on a mailbox first deletes the subscriptions
 * to artifacts that the principal cannot read now, and returns the comments of
 * an expired claim to the queue.
 */
export interface CommentWatchRepository {
  /** Null if no notice waits, or if the agent holds another claim. */
  claimNotice(command: ClaimNotice): Promise<ClaimedNotice | null>;
  /** Whether the agent holds a notice whose claim did not expire. */
  holdsNotice(mailbox: NoticeMailbox): Promise<boolean>;
  listNotices(mailbox: NoticeMailbox): Promise<readonly WaitingNotice[]>;
  /** End a claim and delete its notice. False if there is no such claim. */
  reportNotice(command: ReportNotice): Promise<boolean>;
  unwatch(agentPrincipalId: string, artifactId: string): Promise<void>;
  /** False if the mailbox has the maximum number of subscriptions. */
  watch(command: WatchArtifact): Promise<boolean>;
}
