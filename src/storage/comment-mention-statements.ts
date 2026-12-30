import {z} from "zod";

import {
  agentMentionWaitMilliseconds,
  answerLabel,
  type ArtifactMention,
  type AssignMention,
  type CommentMentionRepository,
  maximumArtifactMentions,
  maximumListedMentions,
  type MemberMention,
  memberNoticeReasons,
  type MentionedComment,
  mentionKinds,
  type MentionTarget,
  type WaitingMention,
} from "../core/comment-mention.js";
import {principalKinds} from "../core/identity.js";
import {agentDispatchStates} from "../core/model.js";
import type {RestrictedArtifactScope} from "../core/ports.js";
import {agentUnavailableStalenessMilliseconds} from "../core/publishing-limits.js";
import {dispatchContentColumns} from "./agent-dispatch-content.js";
import {inEnterableProject, restrictedScopeParameters} from "./restricted-access-storage.js";
import {type SqliteBatch, type SqliteStatement, statement} from "./sqlite-statement.js";

type Dialect = "postgres" | "sqlite";
type Values = SqliteStatement["values"];

const authorKindSchema = z.enum(["human", "service"]);
const commentRow = {
  artifactId: z.string(),
  artifactName: z.string(),
  authorAuthorizedBy: z.string().nullable(),
  authorDisplayName: z.string(),
  authorId: z.string(),
  authorKind: authorKindSchema,
  body: z.string(),
  commentId: z.string(),
  createdAt: z.string(),
  label: z.string(),
  projectId: z.string(),
  threadId: z.string(),
  versionId: z.string(),
} as const;
const memberRowSchema = z.object({...commentRow, readAt: z.string().nullable()});
const waitingRowSchema = z.object({
  ...commentRow,
  anchorJson: z.string().nullable(),
  path: z.string().nullable(),
  target: z.string(),
  versionNumber: z.number(),
});
const countRowSchema = z.object({unread: z.number()});
const artifactRowSchema = z.object({
  agentDisplayName: z.string().nullable(),
  answered: z.number().transform((value) => value === 1),
  commentId: z.string(),
  createdAt: z.string(),
  dispatchState: z.enum(agentDispatchStates).nullable(),
  failureReason: z.string().nullable(),
  kind: z.enum(mentionKinds),
  label: z.string(),
  target: z.string(),
  threadId: z.string(),
}).transform((
  {agentDisplayName, dispatchState, failureReason, ...mention},
): ArtifactMention => ({
  ...mention,
  dispatch: dispatchState === null || agentDisplayName === null
    ? null
    : {agentDisplayName, failureReason, state: dispatchState},
}));

function mentionedComment(
  {
    authorAuthorizedBy,
    authorDisplayName,
    authorId,
    authorKind,
    ...comment
  }: z.infer<z.ZodObject<typeof commentRow>>,
): MentionedComment {
  return {
    ...comment,
    author: {
      authorizedByPrincipalId: authorAuthorizedBy,
      displayName: authorDisplayName,
      principalId: authorId,
      principalKind: authorKind,
    },
  };
}

const memberMention = (row: z.infer<typeof memberRowSchema>): MemberMention => ({
  ...mentionedComment(row),
  readAt: row.readAt,
  reason: row.label === answerLabel
    ? memberNoticeReasons.reply
    : memberNoticeReasons.mention,
});

const waitingMention = (row: z.infer<typeof waitingRowSchema>): WaitingMention => ({
  ...mentionedComment(row),
  anchorJson: row.anchorJson,
  path: row.path,
  target: row.target,
  versionNumber: row.versionNumber,
});

const oneMention = `mention.installation_id = ? AND mention.comment_id = ?
  AND mention.kind = ? AND mention.target = ?`;

const before = (instant: string, milliseconds: number): string =>
  new Date(Date.parse(instant) - milliseconds).toISOString();

const placeholders = (values: readonly unknown[]): string =>
  values.map(() => "?").join(", ");

const readableValues = (scope: RestrictedArtifactScope): Values => {
  const values = restrictedScopeParameters(scope);
  return [...values, ...values];
};

/**
 * Take turns on one mention. In Postgres, a second transaction waits here, and
 * its next statements read the result of the first one.
 */
const lockMention = (values: Values): SqliteStatement => statement(
  `UPDATE comment_mentions SET label = label
   WHERE installation_id = ? AND comment_id = ? AND kind = ? AND target = ?`,
  ...values,
);

/**
 * Store the mentions of comments. Each statement is valid in SQLite, in D1, and
 * in Postgres, so the three databases use this one repository.
 */
export function createCommentMentionRepository(
  batch: SqliteBatch,
  installationId: string,
  dialect: Dialect = "sqlite",
): CommentMentionRepository {
  /** The artifacts of SQLite and D1 have no installation column. */
  const sameInstallation = (row: string): string => dialect === "postgres"
    ? `AND ${row}.installation_id = mention.installation_id`
    : "";

  /** Each mention whose comment exists, with the thread and the artifact. */
  const mentions = `comment_mentions AS mention
    JOIN comment_threads AS thread
      ON thread.id = mention.thread_id ${sameInstallation("thread")}
    JOIN artifacts AS artifact
      ON artifact.id = mention.artifact_id ${sameInstallation("artifact")}
    LEFT JOIN comment_replies AS reply
      ON reply.id = mention.comment_id ${sameInstallation("reply")}`;
  const commentExists =
    "(mention.comment_id = mention.thread_id OR reply.id IS NOT NULL)";
  const authorId = "coalesce(reply.author_principal_id, thread.author_principal_id)";
  // One column of an author can be null, so `coalesce` cannot select its row.
  const authorizedBy = `CASE WHEN reply.id IS NULL
    THEN thread.author_authorized_by_principal_id
    ELSE reply.author_authorized_by_principal_id END`;

  const commentColumns = `artifact.id AS "artifactId", artifact.name AS "artifactName",
    artifact.project_id AS "projectId",
    ${authorizedBy} AS "authorAuthorizedBy",
    coalesce(reply.author_display_name, thread.author_display_name)
      AS "authorDisplayName",
    ${authorId} AS "authorId",
    coalesce(reply.author_principal_kind, thread.author_principal_kind)
      AS "authorKind",
    coalesce(reply.body, thread.body) AS body,
    mention.comment_id AS "commentId", mention.created_at AS "createdAt",
    mention.label AS label, mention.thread_id AS "threadId",
    thread.version_id AS "versionId"`;

  const readable = `artifact.deleted_at IS NULL
    AND (NOT artifact.restricted OR CAST(? AS INTEGER) = 1
      OR artifact.owner_principal_id = CAST(? AS TEXT))
    AND ${inEnterableProject(
      "artifact",
      dialect,
      "CAST(? AS INTEGER)",
      "CAST(? AS TEXT)",
    )}`;

  // An agent that stopped before its report does not keep the mention. The
  // dispatch storage fails such a dispatch only when a person reads it.
  const abandoned = `(
    dispatch.state = 'failed' AND dispatch.failure_reason = 'agent_unavailable'
    OR (
      dispatch.state = 'queued'
      OR dispatch.state = 'claimed' AND dispatch.lease_expires_at < ?
    ) AND NOT EXISTS (
      SELECT 1 FROM registered_agents AS agent
      WHERE agent.id = dispatch.agent_id
        AND agent.installation_id = dispatch.installation_id
        AND agent.last_seen_at >= ?
    )
  )`;
  const abandonedValues = (now: string): Values =>
    [now, before(now, agentUnavailableStalenessMilliseconds)];
  // An agent can read the comment without the inbox and answer it. The answer
  // does not say which name the agent has, so a comment for two agents waits.
  // An agent that wrote the comment does not answer itself.
  const answered = `(
    EXISTS (
      SELECT 1 FROM comment_replies AS answer
      WHERE answer.thread_id = mention.thread_id ${sameInstallation("answer")}
        AND answer.id <> mention.comment_id
        AND answer.created_at >= mention.created_at
        AND (answer.author_principal_kind = '${principalKinds.service}'
          OR answer.author_authorized_by_principal_id IS NOT NULL)
        AND NOT (answer.author_principal_id = ${authorId}
          AND coalesce(answer.author_authorized_by_principal_id, '') =
            coalesce(${authorizedBy}, ''))
    ) AND NOT EXISTS (
      SELECT 1 FROM comment_mentions AS other
      WHERE other.installation_id = mention.installation_id
        AND other.comment_id = mention.comment_id
        AND other.kind = '${mentionKinds.agent}' AND other.target <> mention.target
    )
  )`;
  const waits = `mention.kind = '${mentionKinds.agent}' AND thread.state = 'open'
    AND NOT ${answered}
    AND mention.created_at >= ? AND NOT EXISTS (
      SELECT 1 FROM agent_dispatches AS dispatch
      WHERE dispatch.id = mention.dispatch_id
        AND dispatch.installation_id = mention.installation_id
        AND NOT ${abandoned}
    )`;
  const waitsValues = (now: string): Values =>
    [before(now, agentMentionWaitMilliseconds), ...abandonedValues(now)];

  const mentionValues = (
    commentId: string,
    {kind, target}: MentionTarget,
  ): Values => [installationId, commentId, kind, target];

  const assign = async (command: AssignMention): Promise<boolean> => {
    const {agentDisplayName, agentId, assignedAt, dispatchId, mention} = command;
    const {author, commentId, projectId, target} = mention;
    const selected = mentionValues(commentId, {kind: mentionKinds.agent, target});
    const [kind, contentJson] = dispatchContentColumns(command.content);
    const results = await batch([
      lockMention(selected),
      // The first agent can return, and it must not get the mention again.
      statement(
        `UPDATE agent_dispatches SET state = 'failed', failed_at = ?,
           failure_reason = 'agent_unavailable', updated_at = ?,
           claimed_at = NULL, lease_expires_at = NULL
         WHERE installation_id = ? AND state IN ('queued', 'claimed') AND id = (
           SELECT dispatch.id FROM comment_mentions AS mention
           JOIN agent_dispatches AS dispatch
             ON dispatch.id = mention.dispatch_id
             AND dispatch.installation_id = mention.installation_id
           WHERE ${oneMention} AND ${abandoned}
         )`,
        assignedAt,
        assignedAt,
        installationId,
        ...selected,
        ...abandonedValues(assignedAt),
      ),
      statement(
        `INSERT INTO agent_dispatches (
           id, installation_id, project_id, agent_id, agent_display_name,
           thread_ids_json, note, state, sender_principal_id,
           sender_principal_kind, sender_display_name,
           sender_authorized_by_principal_id, idempotency_key, created_at,
           updated_at, kind, content_json
         )
         SELECT CAST(? AS TEXT), mention.installation_id, artifact.project_id,
           CAST(? AS TEXT), CAST(? AS TEXT), '[]', NULL, 'queued',
           CAST(? AS TEXT), CAST(? AS TEXT), CAST(? AS TEXT), CAST(? AS TEXT),
           CAST(? AS TEXT), CAST(? AS TEXT), CAST(? AS TEXT), CAST(? AS TEXT),
           CAST(? AS TEXT)
         FROM ${mentions}
         WHERE ${oneMention} AND ${commentExists} AND ${waits}
           AND artifact.deleted_at IS NULL AND artifact.project_id = ?`,
        dispatchId,
        agentId,
        agentDisplayName,
        author.principalId,
        author.principalKind,
        author.displayName,
        author.authorizedByPrincipalId,
        // One mention can have more than one dispatch, one after the other.
        dispatchId,
        assignedAt,
        assignedAt,
        kind,
        contentJson,
        ...selected,
        ...waitsValues(assignedAt),
        projectId,
      ),
      statement(
        `UPDATE comment_mentions SET dispatch_id = ?
         WHERE installation_id = ? AND comment_id = ? AND kind = ?
           AND target = ? AND EXISTS (
             SELECT 1 FROM agent_dispatches AS dispatch
             WHERE dispatch.installation_id = ? AND dispatch.id = ?
           )`,
        dispatchId,
        ...selected,
        installationId,
        dispatchId,
      ),
      statement(
        `SELECT 1 AS assigned FROM agent_dispatches AS dispatch
         WHERE dispatch.installation_id = ? AND dispatch.id = ?`,
        installationId,
        dispatchId,
      ),
    ]);
    return results.at(-1)?.length === 1;
  };

  return {
    assign,

    listForArtifact: async (artifactId) => {
      const [rows] = await batch([statement(
        `SELECT mention.comment_id AS "commentId", mention.kind AS kind,
           mention.target AS target, mention.label AS label,
           mention.thread_id AS "threadId", mention.created_at AS "createdAt",
           CASE WHEN ${answered} THEN 1 ELSE 0 END AS answered,
           dispatch.state AS "dispatchState",
           dispatch.agent_display_name AS "agentDisplayName",
           dispatch.failure_reason AS "failureReason"
         FROM ${mentions}
         LEFT JOIN agent_dispatches AS dispatch
           ON dispatch.id = mention.dispatch_id
           AND dispatch.installation_id = mention.installation_id
         WHERE mention.installation_id = ? AND mention.artifact_id = ?
           AND mention.label <> '${answerLabel}' AND ${commentExists}
         ORDER BY mention.created_at DESC, mention.comment_id, mention.kind,
           mention.target
         LIMIT ?`,
        installationId,
        artifactId,
        maximumArtifactMentions,
      )]);
      return artifactRowSchema.array().parse(rows);
    },

    listForMember: async ({memberId, restrictedScope}) => {
      const condition = `mention.installation_id = ?
        AND mention.kind = '${mentionKinds.member}' AND mention.target = ?
        AND ${commentExists} AND ${readable}`;
      const values = [
        installationId,
        memberId,
        ...readableValues(restrictedScope),
      ] as const;
      const [rows, counts] = await batch([
        statement(
          `SELECT ${commentColumns}, mention.read_at AS "readAt"
           FROM ${mentions} WHERE ${condition}
           ORDER BY mention.created_at DESC, mention.comment_id DESC LIMIT ?`,
          ...values,
          maximumListedMentions,
        ),
        statement(
          `SELECT CAST(count(*) AS INTEGER) AS unread
           FROM ${mentions} WHERE ${condition} AND mention.read_at IS NULL`,
          ...values,
        ),
      ]);
      return {
        items: memberRowSchema.array().parse(rows).map(memberMention),
        unread: countRowSchema.parse(counts?.[0]).unread,
      };
    },

    listWaiting: async (filter) => {
      const {
        idleAgentId,
        limit,
        names,
        now,
        onlyAuthorId,
        otherThanAuthorId,
        restrictedScope,
      } = filter;
      if (names.length === 0) return [];
      const [rows] = await batch([statement(
        `SELECT ${commentColumns}, thread.anchor_json AS "anchorJson",
           thread.path AS path, mention.target AS target,
           version.number AS "versionNumber"
         FROM ${mentions}
         JOIN versions AS version
           ON version.id = thread.version_id ${sameInstallation("version")}
         WHERE mention.installation_id = ?
           AND mention.target IN (${placeholders(names)})
           AND ${commentExists} AND ${waits} AND ${readable}
           AND (CAST(? AS TEXT) IS NULL OR ${authorId} = CAST(? AS TEXT))
           AND (CAST(? AS TEXT) IS NULL OR ${authorId} <> CAST(? AS TEXT))
           AND NOT EXISTS (
             SELECT 1 FROM agent_dispatches AS held
             WHERE held.installation_id = mention.installation_id
               AND held.agent_id = CAST(? AS TEXT) AND held.state = 'claimed'
               AND held.lease_expires_at >= ?
           )
         ORDER BY mention.created_at, mention.comment_id, mention.target LIMIT ?`,
        installationId,
        ...names,
        ...waitsValues(now),
        ...readableValues(restrictedScope),
        onlyAuthorId,
        onlyAuthorId,
        otherThanAuthorId,
        otherThanAuthorId,
        idleAgentId,
        now,
        limit,
      )]);
      return waitingRowSchema.array().parse(rows).map(waitingMention);
    },

    markRead: async ({commentId, memberId, readAt}) => {
      await batch([statement(
        `UPDATE comment_mentions SET read_at = ?
         WHERE installation_id = ? AND kind = '${mentionKinds.member}'
           AND target = ? AND read_at IS NULL
           AND (CAST(? AS TEXT) IS NULL OR comment_id = CAST(? AS TEXT))`,
        readAt,
        installationId,
        memberId,
        commentId,
        commentId,
      )]);
    },

    save: async (command) => {
      const {artifactId, commentId, createdAt, threadId} = command;
      const omitted = command.mentions
        .map(() => "AND NOT (kind = ? AND target = ?)").join(" ");
      const omittedValues = command.mentions.flatMap(({kind, target}) => [kind, target]);
      await batch([
        // A reply without the name of the author of the thread still answers that
        // author, so an edit removes the name and not the notice.
        statement(
          `UPDATE comment_mentions SET label = '${answerLabel}'
           WHERE installation_id = ? AND comment_id = ? AND comment_id <> thread_id
             AND kind = '${mentionKinds.member}' ${omitted}
             AND target = (
               SELECT thread.author_principal_id FROM comment_threads AS thread
               WHERE thread.id = comment_mentions.thread_id
                 ${dialect === "postgres"
                   ? "AND thread.installation_id = comment_mentions.installation_id"
                   : ""}
             )`,
          installationId,
          commentId,
          ...omittedValues,
        ),
        // A mention that an agent claimed stays, so its state stays visible.
        statement(
          `DELETE FROM comment_mentions
           WHERE installation_id = ? AND comment_id = ? AND dispatch_id IS NULL
             AND label <> '${answerLabel}' ${omitted}`,
          installationId,
          commentId,
          ...omittedValues,
        ),
        ...command.mentions.map(({kind, label, target}) => statement(
          `INSERT INTO comment_mentions (
             installation_id, comment_id, kind, target, label, thread_id,
             artifact_id, created_at
           )
           SELECT CAST(? AS TEXT), CAST(? AS TEXT), CAST(? AS TEXT),
             CAST(? AS TEXT), CAST(? AS TEXT), thread.id, thread.artifact_id,
             CAST(? AS TEXT)
           FROM comment_threads AS thread
           WHERE thread.installation_id = ? AND thread.id = ?
             AND thread.artifact_id = ? AND (
               thread.id = ? OR EXISTS (
                 SELECT 1 FROM comment_replies AS reply
                 WHERE reply.thread_id = thread.id AND reply.id = ?
                   ${dialect === "postgres"
                     ? "AND reply.installation_id = thread.installation_id"
                     : ""}
               )
             )
           ON CONFLICT (installation_id, comment_id, kind, target)
             DO UPDATE SET label = excluded.label`,
          installationId,
          commentId,
          kind,
          target,
          label,
          createdAt,
          installationId,
          threadId,
          artifactId,
          commentId,
          commentId,
        )),
      ]);
    },
  };
}
