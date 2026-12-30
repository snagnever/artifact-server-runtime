import {z} from "zod";

import {mentionableAgentNames} from "../../../../src/core/comment-mention.js";

const mentionableAgentSchema = z.enum(mentionableAgentNames);

/** Validates one mention in the comments of an artifact. */
export const artifactMentionSchema = z.object({
  agent: z.object({
    displayName: z.string().nullable(),
    state: z.enum(["answered", "claimed", "delivered", "expired", "failed", "waiting"]),
  }).nullable(),
  commentId: z.string(),
  kind: z.enum(["agent", "member"]),
  label: z.string(),
  target: z.string(),
  threadId: z.string(),
});

/** Validates who a comment can mention. */
export const mentionCandidatesSchema = z.object({
  agents: z.array(z.object({
    connectedAgent: z.string().nullable(),
    name: mentionableAgentSchema,
  })),
  members: z.array(z.object({
    email: z.string(),
    memberId: z.string(),
    name: z.string(),
  })),
});

/** Validates the comments that mention the person who reads, and the replies to that person. */
export const ownMentionsSchema = z.object({
  items: z.array(z.object({
    artifactId: z.string(),
    artifactName: z.string(),
    authorId: z.string(),
    authorName: z.string(),
    body: z.string(),
    commentId: z.string(),
    createdAt: z.string(),
    projectId: z.string(),
    readAt: z.string().nullable(),
    reason: z.enum(["mention", "reply"]),
    threadId: z.string(),
    versionId: z.string(),
  })),
  unread: z.number(),
});

/** One person or agent that a comment mentions, and what the agent did with it. */
export type ArtifactMention = z.infer<typeof artifactMentionSchema>;
/** Who a comment can mention. */
export type MentionCandidates = z.infer<typeof mentionCandidatesSchema>;
/** The comments that mention the person who reads, and the replies to that person. */
export type OwnMentions = z.infer<typeof ownMentionsSchema>;
/** One comment that mentions the person who reads, or one reply to that person. */
export type OwnMention = OwnMentions["items"][number];

/** One mention to store with a comment. */
export type MentionInput =
  | {readonly kind: "agent"; readonly name: z.infer<typeof mentionableAgentSchema>}
  | {readonly kind: "member"; readonly memberId: string};
