import {
  type CommentWatchRepository,
  maximumNoticeComments,
  type NoticeMailbox,
} from "../core/comment-watch.js";
import {
  claimedNotice,
  waitingNotices,
  type WatchedComment,
} from "./comment-watch-row.js";
import {restrictedScopeParameters} from "./restricted-access-storage.js";
import {
  readableArtifact,
  type SqliteBatch,
  type SqliteStatement,
  statement,
} from "./sqlite-statement.js";

/** The number of comments in the open notice of the watch. */
const openComments = `(
  SELECT count(*) FROM comment_watch_items AS item
  WHERE item.agent_id = comment_watches.agent_id
    AND item.artifact_id = comment_watches.artifact_id
    AND item.notice_id IS NULL
)`;

/**
 * Add a new comment to the notices of its artifact, in the transaction that
 * stores the comment. The statements change nothing if no such comment exists.
 */
export function watchedCommentStatements(
  {artifactId, authorPrincipalId, createdAt, id, threadId}: WatchedComment,
): readonly SqliteStatement[] {
  const receives = `comment_watches.artifact_id = ?
    AND comment_watches.principal_id <> ?
    AND EXISTS (
      SELECT 1 FROM comment_threads WHERE id = ?
      UNION ALL SELECT 1 FROM comment_replies WHERE id = ?
    )`;
  const values = [artifactId, authorPrincipalId, id, id] as const;
  return [
    // A principal that lost access keeps no subscription. Administrators have
    // no mailbox, so the owner is the only reader of a restricted artifact.
    statement(
      `DELETE FROM comment_watches
       WHERE artifact_id = ? AND EXISTS (
         SELECT 1 FROM artifacts AS artifact
         WHERE artifact.id = comment_watches.artifact_id
           AND artifact.restricted = 1
           AND artifact.owner_principal_id IS NOT comment_watches.principal_id
       )`,
      artifactId,
    ),
    statement(
      `UPDATE comment_watches SET more_comments = 1
       WHERE ${receives} AND ${openComments} >= ?`,
      ...values,
      maximumNoticeComments,
    ),
    statement(
      `INSERT INTO comment_watch_items (
         agent_id, artifact_id, comment_id, thread_id, created_at
       )
       SELECT agent_id, artifact_id, ?, ?, ? FROM comment_watches
       WHERE ${receives} AND ${openComments} < ?`,
      id,
      threadId,
      createdAt,
      ...values,
      maximumNoticeComments,
    ),
  ];
}

/** Bring a mailbox up to date before an operation on it. */
function refreshStatements(
  {agentId, now, restrictedScope}: NoticeMailbox,
): readonly SqliteStatement[] {
  return [
    statement(
      `DELETE FROM comment_watches
       WHERE agent_id = ? AND NOT EXISTS (
         SELECT 1 FROM artifacts AS artifact
         WHERE artifact.id = comment_watches.artifact_id AND ${readableArtifact}
       )`,
      agentId,
      ...restrictedScopeParameters(restrictedScope),
    ),
    statement(
      `DELETE FROM comment_watch_items
       WHERE agent_id = ? AND comment_id <> thread_id
         AND NOT EXISTS (SELECT 1 FROM comment_replies WHERE id = comment_id)`,
      agentId,
    ),
    statement(
      `UPDATE comment_watch_items SET notice_id = NULL
       WHERE agent_id = ? AND notice_id IN (
         SELECT notice_id FROM comment_watches
         WHERE agent_id = ? AND lease_expires_at < ?
       )`,
      agentId,
      agentId,
      now,
    ),
    statement(
      `UPDATE comment_watches SET
         more_comments = max(more_comments, notice_more_comments),
         notice_id = NULL, notice_more_comments = 0, lease_expires_at = NULL
       WHERE agent_id = ? AND lease_expires_at < ?`,
      agentId,
      now,
    ),
  ];
}

/** Store comment subscriptions in SQLite, or in D1. */
export function createSqliteCommentWatchRepository(
  batch: SqliteBatch,
): CommentWatchRepository {
  return {
    claimNotice: async (command) => {
      const {agentId, leaseExpiresAt, noticeId, now} = command;
      const results = await batch([
        ...refreshStatements(command),
        statement(
          `UPDATE comment_watches SET
             notice_id = ?, lease_expires_at = ?,
             notice_more_comments =
               CASE WHEN ${openComments} > ? THEN 1 ELSE more_comments END,
             more_comments = 0
           WHERE agent_id = ? AND artifact_id = (
             SELECT artifact_id FROM comment_watch_items
             WHERE agent_id = ? AND notice_id IS NULL
             ORDER BY created_at, comment_id LIMIT 1
           ) AND NOT EXISTS (
             SELECT 1 FROM comment_watches AS held
             WHERE held.agent_id = ? AND held.notice_id IS NOT NULL
           ) AND NOT EXISTS (
             SELECT 1 FROM agent_dispatches AS dispatch
             WHERE dispatch.agent_id = ? AND dispatch.state = 'claimed'
               AND dispatch.lease_expires_at >= ?
           )`,
          noticeId,
          leaseExpiresAt,
          maximumNoticeComments,
          agentId,
          agentId,
          agentId,
          agentId,
          now,
        ),
        statement(
          `UPDATE comment_watch_items SET notice_id = ?
           WHERE agent_id = ? AND comment_id IN (
             SELECT item.comment_id FROM comment_watch_items AS item
             JOIN comment_watches AS watch
               ON watch.agent_id = item.agent_id
               AND watch.artifact_id = item.artifact_id
             WHERE watch.notice_id = ?
             ORDER BY item.created_at, item.comment_id LIMIT ?
           )`,
          noticeId,
          agentId,
          noticeId,
          maximumNoticeComments,
        ),
        // The notice says that these comments exist.
        statement(
          `DELETE FROM comment_watch_items
           WHERE agent_id = ? AND notice_id IS NULL AND artifact_id = (
             SELECT artifact_id FROM comment_watches WHERE notice_id = ?
           )`,
          agentId,
          noticeId,
        ),
        statement(
          `SELECT item.artifact_id AS artifactId, item.comment_id AS commentId,
             item.created_at AS createdAt, item.thread_id AS threadId,
             watch.notice_more_comments AS moreComments,
             artifact.project_id AS projectId
           FROM comment_watch_items AS item
           JOIN comment_watches AS watch ON watch.notice_id = item.notice_id
           JOIN artifacts AS artifact ON artifact.id = item.artifact_id
           WHERE item.notice_id = ?
           ORDER BY item.created_at, item.comment_id`,
          noticeId,
        ),
      ]);
      return claimedNotice(noticeId, results.at(-1) ?? []);
    },

    holdsNotice: async (mailbox) => {
      const results = await batch([
        ...refreshStatements(mailbox),
        statement(
          `SELECT 1 FROM comment_watches
           WHERE agent_id = ? AND notice_id IS NOT NULL`,
          mailbox.agentId,
        ),
      ]);
      return results.at(-1)?.length !== 0;
    },

    listNotices: async (mailbox) => {
      const results = await batch([
        ...refreshStatements(mailbox),
        statement(
          `SELECT item.artifact_id AS artifactId,
             min(count(*), ?) AS commentCount,
             min(item.created_at) AS createdAt,
             max(watch.more_comments, count(*) > ?) AS moreComments,
             artifact.project_id AS projectId
           FROM comment_watch_items AS item
           JOIN comment_watches AS watch
             ON watch.agent_id = item.agent_id
             AND watch.artifact_id = item.artifact_id
           JOIN artifacts AS artifact ON artifact.id = item.artifact_id
           WHERE item.agent_id = ? AND item.notice_id IS NULL
           GROUP BY item.artifact_id
           ORDER BY createdAt, item.artifact_id`,
          maximumNoticeComments,
          maximumNoticeComments,
          mailbox.agentId,
        ),
      ]);
      return waitingNotices(results.at(-1) ?? []);
    },

    reportNotice: async ({agentId, noticeId}) => {
      const held = "agent_id = ? AND notice_id = ?";
      const values = [agentId, noticeId] as const;
      const [rows] = await batch([
        statement(`SELECT 1 FROM comment_watches WHERE ${held}`, ...values),
        statement(
          `DELETE FROM comment_watch_items WHERE notice_id IN (
             SELECT notice_id FROM comment_watches WHERE ${held}
           )`,
          ...values,
        ),
        statement(
          `UPDATE comment_watches SET
             notice_id = NULL, notice_more_comments = 0, lease_expires_at = NULL
           WHERE ${held}`,
          ...values,
        ),
      ]);
      return rows?.length === 1;
    },

    unwatch: async (principalId, artifactId) => {
      await batch([statement(
        "DELETE FROM comment_watches WHERE principal_id = ? AND artifact_id = ?",
        principalId,
        artifactId,
      )]);
    },

    watch: async (command) => {
      const {agentId, artifactId, maximumWatches, now} = command;
      const results = await batch([
        ...refreshStatements(command),
        statement(
          `INSERT INTO comment_watches (
             agent_id, artifact_id, principal_id, created_at
           )
           SELECT agent.id, artifact.id, agent.principal_id, ?
           FROM registered_agents AS agent, artifacts AS artifact
           WHERE agent.id = ?
             AND artifact.id = ? AND artifact.deleted_at IS NULL AND (
               (SELECT count(*) FROM comment_watches WHERE agent_id = ?) < ?
               OR EXISTS (
                 SELECT 1 FROM comment_watches
                 WHERE agent_id = ? AND artifact_id = ?
               )
             )
           ON CONFLICT (agent_id, artifact_id) DO NOTHING`,
          now,
          agentId,
          artifactId,
          agentId,
          maximumWatches,
          agentId,
          artifactId,
        ),
        statement(
          "SELECT 1 FROM comment_watches WHERE agent_id = ? AND artifact_id = ?",
          agentId,
          artifactId,
        ),
      ]);
      return results.at(-1)?.length === 1;
    },
  };
}
