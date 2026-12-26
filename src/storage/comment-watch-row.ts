import {z} from "zod";

import type {ClaimedNotice, WaitingNotice} from "../core/comment-watch.js";

/** One new comment for the watches of its artifact. */
export interface WatchedComment {
  readonly artifactId: string;
  readonly authorPrincipalId: string;
  readonly createdAt: string;
  /** The ID of the reply, or of the thread for its first comment. */
  readonly id: string;
  readonly threadId: string;
}

const waitingNoticeRowSchema = z.object({
  artifactId: z.string(),
  commentCount: z.number(),
  createdAt: z.string(),
  moreComments: z.number(),
  projectId: z.string(),
}).transform((row): WaitingNotice => ({
  ...row,
  moreComments: row.moreComments === 1,
}));

const claimedNoticeRowSchema = z.object({
  artifactId: z.string(),
  commentId: z.string(),
  createdAt: z.string(),
  moreComments: z.number(),
  projectId: z.string(),
  threadId: z.string(),
});

/** Read the open notices of a mailbox. */
export function waitingNotices(rows: readonly object[]): readonly WaitingNotice[] {
  return waitingNoticeRowSchema.array().parse(rows);
}

/** Read a claimed notice from the rows of its comments. */
export function claimedNotice(id: string, rows: readonly object[]): ClaimedNotice | null {
  const comments = claimedNoticeRowSchema.array().parse(rows);
  const [first] = comments;
  if (first === undefined) return null;
  return {
    artifactId: first.artifactId,
    comments: comments.map(({commentId, createdAt, threadId}) => ({
      createdAt,
      replyId: commentId === threadId ? null : commentId,
      threadId,
    })),
    id,
    moreComments: first.moreComments === 1,
    projectId: first.projectId,
  };
}
