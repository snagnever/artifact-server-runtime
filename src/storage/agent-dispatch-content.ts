import {z} from "zod";

import {
  type AgentDispatchKind,
  agentDispatchKinds,
  type AgentDispatchState,
  agentDispatchStates,
  type PageMessageContent,
} from "../core/model.js";

const contentSchema = z.object({
  artifactId: z.string(),
  artifactName: z.string(),
  kind: z.literal(agentDispatchKinds.pageMessage),
  text: z.string(),
  versionId: z.string(),
  versionNumber: z.number().int().positive(),
});

/** The columns that let a dispatch carry more than comment threads. */
export const agentDispatchContentStatements: readonly string[] = [
  "ALTER TABLE agent_dispatches ADD COLUMN kind TEXT NOT NULL DEFAULT 'comments'",
  "ALTER TABLE agent_dispatches ADD COLUMN content_json TEXT",
];

/** The values of the columns `kind` and `content_json`. */
export function dispatchContentColumns(
  content: PageMessageContent | null,
): readonly [AgentDispatchKind, string | null] {
  return content === null
    ? [agentDispatchKinds.comments, null]
    : [content.kind, JSON.stringify(content)];
}

/**
 * The values of the columns `state` and `addressed_at` after a delivery. A page
 * message has no threads to resolve, so its delivery also completes it.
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
): PageMessageContent | null {
  return contentJson === null ? null : contentSchema.parse(JSON.parse(contentJson));
}
