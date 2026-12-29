import {Effect} from "effect";
import {SqlClient} from "effect/unstable/sql/SqlClient";

import {
  type ClaimedNotice,
  type ClaimNotice,
  type CommentWatchRepository,
  maximumNoticeComments,
  type NoticeMailbox,
  type ReportNotice,
  type WaitingNotice,
  type WatchArtifact,
} from "../core/comment-watch.js";
import {
  claimedNotice,
  waitingNotices,
  type WatchedComment,
} from "./comment-watch-row.js";
import type {PostgresDatabase} from "./postgres-database.js";
import {inEnterableProjectFragment} from "./postgres-statement.js";
import {restrictedScopeParameters} from "./restricted-access-storage.js";

/**
 * Add a new comment to the notices of its artifact. Run it in the transaction
 * that stores the comment.
 */
export const addWatchedComment = Effect.fn("addWatchedComment")(function*(
  installationId: string,
  {artifactId, authorPrincipalId, createdAt, id, threadId}: WatchedComment,
) {
  const sql = yield* SqlClient;
  // A principal that lost access keeps no subscription. Administrators have
  // no mailbox, so the owner is the only reader of a restricted artifact.
  yield* sql`DELETE FROM comment_watches AS watch
    USING artifacts AS artifact
    WHERE watch.installation_id = ${installationId}
      AND watch.artifact_id = ${artifactId}
      AND artifact.installation_id = watch.installation_id
      AND artifact.id = watch.artifact_id AND artifact.restricted
      AND artifact.owner_principal_id IS DISTINCT FROM watch.principal_id`;
  // The lock keeps the limit of a notice with simultaneous comments.
  yield* sql`SELECT 1 FROM comment_watches
    WHERE installation_id = ${installationId} AND artifact_id = ${artifactId}
    ORDER BY agent_id FOR UPDATE`;
  const openComments = sql`(
    SELECT count(*) FROM comment_watch_items AS item
    WHERE item.installation_id = watch.installation_id
      AND item.agent_id = watch.agent_id
      AND item.artifact_id = watch.artifact_id AND item.notice_id IS NULL
  )`;
  yield* sql`UPDATE comment_watches AS watch SET more_comments = TRUE
    WHERE watch.installation_id = ${installationId}
      AND watch.artifact_id = ${artifactId}
      AND watch.principal_id <> ${authorPrincipalId}
      AND ${openComments} >= ${maximumNoticeComments}`;
  yield* sql`INSERT INTO comment_watch_items (
      installation_id, agent_id, artifact_id, comment_id, thread_id, created_at
    )
    SELECT watch.installation_id, watch.agent_id, watch.artifact_id,
      ${id}::text, ${threadId}::text, ${createdAt}::text
    FROM comment_watches AS watch
    WHERE watch.installation_id = ${installationId}
      AND watch.artifact_id = ${artifactId}
      AND watch.principal_id <> ${authorPrincipalId}
      AND ${openComments} < ${maximumNoticeComments}`;
});

/** Stores comment subscriptions in one installation of a shared database. */
export class PostgresCommentWatchRepository implements CommentWatchRepository {
  readonly #database: PostgresDatabase;
  readonly #installationId: string;

  constructor(database: PostgresDatabase, installationId: string) {
    this.#database = database;
    this.#installationId = installationId;
  }

  async claimNotice(command: ClaimNotice): Promise<ClaimedNotice | null> {
    const {agentId, leaseExpiresAt, noticeId, now} = command;
    const installationId = this.#installationId;
    const rows = await this.#database.run(Effect.gen({self: this}, function*() {
      const sql = yield* SqlClient;
      return yield* sql.withTransaction(Effect.gen({self: this}, function*() {
        yield* this.#refresh(command);
        const held = yield* sql`SELECT 1 FROM comment_watches
          WHERE installation_id = ${installationId} AND agent_id = ${agentId}
            AND notice_id IS NOT NULL
          UNION ALL
          SELECT 1 FROM agent_dispatches
          WHERE installation_id = ${installationId} AND agent_id = ${agentId}
            AND state = 'claimed' AND lease_expires_at >= ${now}`;
        if (held.length > 0) return [];
        yield* sql`UPDATE comment_watches AS watch SET
            notice_id = ${noticeId}, lease_expires_at = ${leaseExpiresAt},
            notice_more_comments = watch.more_comments OR (
              SELECT count(*) FROM comment_watch_items AS item
              WHERE item.installation_id = watch.installation_id
                AND item.agent_id = watch.agent_id
                AND item.artifact_id = watch.artifact_id
            ) > ${maximumNoticeComments},
            more_comments = FALSE
          WHERE watch.installation_id = ${installationId}
            AND watch.agent_id = ${agentId} AND watch.artifact_id = (
              SELECT artifact_id FROM comment_watch_items
              WHERE installation_id = ${installationId}
                AND agent_id = ${agentId} AND notice_id IS NULL
              ORDER BY created_at, comment_id LIMIT 1
            )`;
        yield* sql`UPDATE comment_watch_items SET notice_id = ${noticeId}
          WHERE installation_id = ${installationId} AND agent_id = ${agentId}
            AND comment_id IN (
              SELECT item.comment_id FROM comment_watch_items AS item
              JOIN comment_watches AS watch
                ON watch.installation_id = item.installation_id
                AND watch.agent_id = item.agent_id
                AND watch.artifact_id = item.artifact_id
              WHERE watch.installation_id = ${installationId}
                AND watch.notice_id = ${noticeId}
              ORDER BY item.created_at, item.comment_id
              LIMIT ${maximumNoticeComments}
            )`;
        // The notice says that these comments exist.
        yield* sql`DELETE FROM comment_watch_items
          WHERE installation_id = ${installationId} AND agent_id = ${agentId}
            AND notice_id IS NULL AND artifact_id = (
              SELECT artifact_id FROM comment_watches
              WHERE installation_id = ${installationId}
                AND notice_id = ${noticeId}
            )`;
        return yield* sql`SELECT item.artifact_id AS "artifactId",
            item.comment_id AS "commentId", item.created_at AS "createdAt",
            item.thread_id AS "threadId",
            watch.notice_more_comments::int AS "moreComments",
            artifact.project_id AS "projectId"
          FROM comment_watch_items AS item
          JOIN comment_watches AS watch
            ON watch.installation_id = item.installation_id
            AND watch.notice_id = item.notice_id
          JOIN artifacts AS artifact
            ON artifact.installation_id = item.installation_id
            AND artifact.id = item.artifact_id
          WHERE item.installation_id = ${installationId}
            AND item.notice_id = ${noticeId}
          ORDER BY item.created_at, item.comment_id`;
      }));
    }));
    return claimedNotice(noticeId, rows);
  }

  async holdsNotice(mailbox: NoticeMailbox): Promise<boolean> {
    const installationId = this.#installationId;
    const rows = await this.#database.run(Effect.gen({self: this}, function*() {
      const sql = yield* SqlClient;
      return yield* sql.withTransaction(Effect.gen({self: this}, function*() {
        yield* this.#refresh(mailbox);
        return yield* sql`SELECT 1 FROM comment_watches
          WHERE installation_id = ${installationId}
            AND agent_id = ${mailbox.agentId} AND notice_id IS NOT NULL`;
      }));
    }));
    return rows.length > 0;
  }

  async listNotices(mailbox: NoticeMailbox): Promise<readonly WaitingNotice[]> {
    const installationId = this.#installationId;
    return waitingNotices(
      await this.#database.run(Effect.gen({self: this}, function*() {
        const sql = yield* SqlClient;
        return yield* sql.withTransaction(Effect.gen({self: this}, function*() {
          yield* this.#refresh(mailbox);
          return yield* sql`SELECT item.artifact_id AS "artifactId",
              least(count(*), ${maximumNoticeComments})::int AS "commentCount",
              min(item.created_at) AS "createdAt",
              (bool_or(watch.more_comments)
                OR count(*) > ${maximumNoticeComments})::int AS "moreComments",
              artifact.project_id AS "projectId"
            FROM comment_watch_items AS item
            JOIN comment_watches AS watch
              ON watch.installation_id = item.installation_id
              AND watch.agent_id = item.agent_id
              AND watch.artifact_id = item.artifact_id
            JOIN artifacts AS artifact
              ON artifact.installation_id = item.installation_id
              AND artifact.id = item.artifact_id
            WHERE item.installation_id = ${installationId}
              AND item.agent_id = ${mailbox.agentId} AND item.notice_id IS NULL
            GROUP BY item.artifact_id, artifact.project_id
            ORDER BY min(item.created_at), item.artifact_id`;
        }));
      })),
    );
  }

  async reportNotice(command: ReportNotice): Promise<boolean> {
    const {agentId, noticeId} = command;
    const installationId = this.#installationId;
    const ended = await this.#database.run(Effect.gen(function*() {
      const sql = yield* SqlClient;
      return yield* sql.withTransaction(Effect.gen(function*() {
        const watches = yield* sql`UPDATE comment_watches SET
            notice_id = NULL, notice_more_comments = FALSE, lease_expires_at = NULL
          WHERE installation_id = ${installationId} AND agent_id = ${agentId}
            AND notice_id = ${noticeId}
          RETURNING 1`;
        if (watches.length === 1) {
          yield* sql`DELETE FROM comment_watch_items
            WHERE installation_id = ${installationId}
              AND agent_id = ${agentId} AND notice_id = ${noticeId}`;
        }
        return watches;
      }));
    }));
    return ended.length === 1;
  }

  async unwatch(agentPrincipalId: string, artifactId: string): Promise<void> {
    const installationId = this.#installationId;
    await this.#database.run(Effect.gen(function*() {
      const sql = yield* SqlClient;
      yield* sql`DELETE FROM comment_watches
        WHERE installation_id = ${installationId}
          AND principal_id = ${agentPrincipalId} AND artifact_id = ${artifactId}`;
    }));
  }

  async watch(command: WatchArtifact): Promise<boolean> {
    const {agentId, artifactId, maximumWatches, now} = command;
    const installationId = this.#installationId;
    const rows = await this.#database.run(Effect.gen({self: this}, function*() {
      const sql = yield* SqlClient;
      return yield* sql.withTransaction(Effect.gen({self: this}, function*() {
        yield* this.#refresh(command);
        yield* sql`INSERT INTO comment_watches (
            installation_id, agent_id, artifact_id, principal_id, created_at
          )
          SELECT agent.installation_id, agent.id, artifact.id,
            agent.principal_id, ${now}::text
          FROM registered_agents AS agent
          JOIN artifacts AS artifact
            ON artifact.installation_id = agent.installation_id
          WHERE agent.installation_id = ${installationId}
            AND agent.id = ${agentId}
            AND artifact.id = ${artifactId} AND artifact.deleted_at IS NULL AND (
              (
                SELECT count(*) FROM comment_watches
                WHERE installation_id = ${installationId}
                  AND agent_id = ${agentId}
              ) < ${maximumWatches}
              OR EXISTS (
                SELECT 1 FROM comment_watches
                WHERE installation_id = ${installationId}
                  AND agent_id = ${agentId} AND artifact_id = ${artifactId}
              )
            )
          ON CONFLICT (installation_id, agent_id, artifact_id) DO NOTHING`;
        return yield* sql`SELECT 1 FROM comment_watches
          WHERE installation_id = ${installationId}
            AND agent_id = ${agentId} AND artifact_id = ${artifactId}`;
      }));
    }));
    return rows.length === 1;
  }

  /** Bring a mailbox up to date before an operation on it. */
  #refresh({agentId, now, restrictedScope}: NoticeMailbox) {
    const installationId = this.#installationId;
    const [readsAll, owner] = restrictedScopeParameters(restrictedScope);
    return Effect.gen(function*() {
      const sql = yield* SqlClient;
      // The operations on one mailbox run one after another.
      yield* sql`SELECT 1 FROM registered_agents
        WHERE installation_id = ${installationId} AND id = ${agentId}
        FOR UPDATE`;
      yield* sql`DELETE FROM comment_watches AS watch
        USING artifacts AS artifact
        WHERE watch.installation_id = ${installationId}
          AND watch.agent_id = ${agentId}
          AND artifact.installation_id = watch.installation_id
          AND artifact.id = watch.artifact_id
          AND NOT (
            artifact.deleted_at IS NULL AND (
              NOT artifact.restricted OR ${readsAll}::int = 1
              OR artifact.owner_principal_id IS NOT DISTINCT FROM
                coalesce(${owner}::text, '')
            ) AND ${inEnterableProjectFragment(sql, "artifact", restrictedScope)}
          )`;
      yield* sql`DELETE FROM comment_watch_items AS item
        WHERE item.installation_id = ${installationId}
          AND item.agent_id = ${agentId} AND item.comment_id <> item.thread_id
          AND NOT EXISTS (
            SELECT 1 FROM comment_replies AS reply
            WHERE reply.installation_id = item.installation_id
              AND reply.id = item.comment_id
          )`;
      yield* sql`UPDATE comment_watch_items AS item SET notice_id = NULL
        FROM comment_watches AS watch
        WHERE watch.installation_id = ${installationId}
          AND watch.agent_id = ${agentId} AND watch.lease_expires_at < ${now}
          AND item.installation_id = watch.installation_id
          AND item.notice_id = watch.notice_id`;
      yield* sql`UPDATE comment_watches SET
          more_comments = more_comments OR notice_more_comments,
          notice_id = NULL, notice_more_comments = FALSE, lease_expires_at = NULL
        WHERE installation_id = ${installationId} AND agent_id = ${agentId}
          AND lease_expires_at < ${now}`;
    });
  }
}
