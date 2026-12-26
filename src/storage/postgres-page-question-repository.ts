import {Effect} from "effect";
import {SqlClient} from "effect/unstable/sql/SqlClient";

import type {
  EndPageQuestion,
  OpenPageQuestion,
  PageQuestionLimits,
  PageQuestionOwner,
  PageQuestionRepository,
  StoredPageQuestion,
} from "../core/page-questions.js";
import {pageQuestionsFromRows} from "./page-question-statements.js";
import type {PostgresDatabase} from "./postgres-database.js";

/** The Postgres form of `pageQuestionTableStatements`. */
export const postgresPageQuestionTableStatements = [
  `CREATE TABLE artifact_page_questions (
    installation_id TEXT NOT NULL,
    id TEXT NOT NULL COLLATE "C",
    artifact_id TEXT NOT NULL,
    principal_id TEXT NOT NULL,
    created_at TEXT NOT NULL COLLATE "C",
    expires_at TEXT NOT NULL COLLATE "C",
    state TEXT CHECK (state IN ('answered', 'canceled', 'failed')),
    answer_text TEXT,
    PRIMARY KEY (installation_id, id),
    FOREIGN KEY (installation_id, artifact_id)
      REFERENCES artifact_runtime(installation_id, artifact_id)
  )`,
  `CREATE INDEX artifact_page_questions_owner
    ON artifact_page_questions (installation_id, artifact_id, principal_id, created_at)`,
  `CREATE INDEX artifact_page_questions_expiry
    ON artifact_page_questions (installation_id, expires_at)`,
] as const;

/** Stores the questions of pages in one installation of a shared database. */
export class PostgresPageQuestionRepository implements PageQuestionRepository {
  readonly #database: PostgresDatabase;
  readonly #installationId: string;

  constructor(database: PostgresDatabase, installationId: string) {
    this.#database = database;
    this.#installationId = installationId;
  }

  async deleteExpired(now: string): Promise<void> {
    const installationId = this.#installationId;
    await this.#database.run(Effect.gen(function*() {
      const sql = yield* SqlClient;
      yield* sql.withTransaction(Effect.gen(function*() {
        // Another replica can delete the same rows, so neither waits for them.
        const expired = yield* sql<{readonly id: string}>`
          SELECT id AS "id" FROM artifact_page_questions
          WHERE installation_id = ${installationId} AND expires_at <= ${now}
          FOR UPDATE SKIP LOCKED`;
        if (expired.length === 0) return;
        const ids = sql.in(expired.map(({id}) => id));
        yield* sql`DELETE FROM agent_dispatches
          WHERE installation_id = ${installationId} AND id IN ${ids}`;
        yield* sql`DELETE FROM artifact_page_questions
          WHERE installation_id = ${installationId} AND id IN ${ids}`;
      }));
    }));
  }

  async discard(id: string): Promise<void> {
    const installationId = this.#installationId;
    await this.#database.run(Effect.gen(function*() {
      const sql = yield* SqlClient;
      yield* sql`DELETE FROM artifact_page_questions
        WHERE installation_id = ${installationId} AND id = ${id}`;
    }));
  }

  async end({answerText, expiresAt, id, state}: EndPageQuestion): Promise<boolean> {
    const installationId = this.#installationId;
    const ended = await this.#database.run(Effect.gen(function*() {
      const sql = yield* SqlClient;
      return yield* sql`UPDATE artifact_page_questions
        SET state = ${state}, answer_text = ${answerText}, expires_at = ${expiresAt}
        WHERE installation_id = ${installationId} AND id = ${id}
          AND state IS NULL
        RETURNING id`;
    }));
    return ended.length === 1;
  }

  async list(
    {artifactId, principalId}: PageQuestionOwner,
    now: string,
  ): Promise<readonly StoredPageQuestion[]> {
    const installationId = this.#installationId;
    return pageQuestionsFromRows(await this.#database.run(Effect.gen(function*() {
      const sql = yield* SqlClient;
      return yield* sql`SELECT question.id AS "id",
          question.created_at AS "createdAt", question.state AS "state",
          question.answer_text AS "answerText",
          dispatch.content_json AS "contentJson",
          dispatch.state AS "dispatchState",
          agent.last_seen_at AS "agentLastSeenAt"
        FROM artifact_page_questions AS question
        LEFT JOIN agent_dispatches AS dispatch
          ON dispatch.installation_id = question.installation_id
          AND dispatch.id = question.id
        LEFT JOIN registered_agents AS agent
          ON agent.installation_id = dispatch.installation_id
          AND agent.id = dispatch.agent_id
        WHERE question.installation_id = ${installationId}
          AND question.artifact_id = ${artifactId}
          AND question.principal_id = ${principalId}
          AND question.expires_at > ${now}
        ORDER BY question.created_at, question.id`;
    })));
  }

  /** The lock makes the counts exact when several replicas get a question. */
  async open(
    {artifactId, createdAt, expiresAt, id, principalId}: OpenPageQuestion,
    {maximumOpen, maximumRecent, recentSince}: PageQuestionLimits,
  ): Promise<boolean> {
    const installationId = this.#installationId;
    return this.#database.run(Effect.gen(function*() {
      const sql = yield* SqlClient;
      return yield* sql.withTransaction(Effect.gen(function*() {
        yield* sql`SELECT pg_advisory_xact_lock(hashtextextended(
          ${`page-questions:${installationId}:${artifactId}:${principalId}`}, 0
        ))`;
        const owned = sql`installation_id = ${installationId}
          AND artifact_id = ${artifactId} AND principal_id = ${principalId}`;
        const stored = yield* sql`INSERT INTO artifact_page_questions (
            installation_id, id, artifact_id, principal_id, created_at, expires_at
          )
          SELECT ${installationId}, ${id}, ${artifactId}, ${principalId},
            ${createdAt}, ${expiresAt}
          WHERE (
            SELECT count(*) FROM artifact_page_questions
            WHERE ${owned} AND state IS NULL
          ) < ${maximumOpen} AND (
            SELECT count(*) FROM artifact_page_questions
            WHERE ${owned} AND created_at > ${recentSince}
          ) < ${maximumRecent}
          ON CONFLICT (installation_id, id) DO NOTHING
          RETURNING id`;
        return stored.length === 1;
      }));
    }));
  }
}
