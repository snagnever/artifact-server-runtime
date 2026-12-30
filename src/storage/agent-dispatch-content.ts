import {z} from "zod";

import {
  type AgentDispatchKind,
  agentDispatchKinds,
  type AgentDispatchState,
  agentDispatchStates,
  type DispatchContent,
} from "../core/model.js";

const pageText = {
  artifactId: z.string(),
  artifactName: z.string(),
  text: z.string(),
  versionId: z.string(),
  versionNumber: z.number().int().positive(),
} as const;
const contentSchema = z.discriminatedUnion("kind", [
  z.object({
    ...pageText,
    kind: z.literal(agentDispatchKinds.commentMention),
    label: z.string(),
    path: z.string().nullable(),
    quote: z.string().nullable(),
    replyId: z.string().nullable(),
    threadId: z.string(),
  }),
  z.object({...pageText, kind: z.literal(agentDispatchKinds.pageMessage)}),
  z.object({
    ...pageText,
    kind: z.literal(agentDispatchKinds.pageQuestion),
    reference: z.string().nullable(),
    schemaJson: z.string().nullable(),
  }),
]);

/** The columns that let a dispatch carry more than comment threads. */
export const agentDispatchContentStatements: readonly string[] = [
  "ALTER TABLE agent_dispatches ADD COLUMN kind TEXT NOT NULL DEFAULT 'comments'",
  "ALTER TABLE agent_dispatches ADD COLUMN content_json TEXT",
];

/** The values of the columns `kind` and `content_json`. */
export function dispatchContentColumns(
  content: DispatchContent | null,
): readonly [AgentDispatchKind, string | null] {
  return content === null
    ? [agentDispatchKinds.comments, null]
    : [content.kind, JSON.stringify(content)];
}

/**
 * The values of the columns `state` and `addressed_at` after a delivery. The text
 * of a page has no threads to resolve, and the comment of a mention stays with
 * its author, so the delivery also completes the dispatch. The row of a question
 * has the state of its answer.
 */
export function deliveredDispatchColumns(
  contentJson: string | null,
  deliveredAt: string,
): readonly [AgentDispatchState, string | null] {
  return contentJson === null
    ? [agentDispatchStates.delivered, null]
    : [agentDispatchStates.addressed, deliveredAt];
}

/** Read the column `content_json`. */
export function dispatchContentFromColumn(
  contentJson: string | null,
): DispatchContent | null {
  return contentJson === null ? null : contentSchema.parse(JSON.parse(contentJson));
}
