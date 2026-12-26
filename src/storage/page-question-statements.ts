import {z} from "zod";

import {
  type PageQuestionRepository,
  type StoredPageQuestion,
} from "../core/page-questions.js";
import {type SqliteBatch, statement} from "./sqlite-statement.js";

/**
 * The questions of pages for SQLite and Cloudflare D1, which runs SQLite.
 *
 * The text of a question is in the content of the dispatch with the same ID.
 * The question row keeps the limits and the answer, because a dispatch ends
 * when the agent takes it.
 */
export const pageQuestionTableStatements = [
  `CREATE TABLE IF NOT EXISTS artifact_page_questions (
    id TEXT PRIMARY KEY,
    artifact_id TEXT NOT NULL REFERENCES artifact_runtime(artifact_id),
    principal_id TEXT NOT NULL,
    created_at TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    state TEXT CHECK (state IN ('answered', 'canceled', 'failed')),
    answer_text TEXT
  ) STRICT`,
  `CREATE INDEX IF NOT EXISTS artifact_page_questions_owner
    ON artifact_page_questions (artifact_id, principal_id, created_at)`,
  `CREATE INDEX IF NOT EXISTS artifact_page_questions_expiry
    ON artifact_page_questions (expires_at)`,
] as const;

/**
 * Tell the agent of a person from an agent that each member can use. Before
 * this column, only service principals registered agents.
 */
export const agentPrincipalKindStatement =
  "ALTER TABLE registered_agents ADD COLUMN principal_kind TEXT NOT NULL DEFAULT 'service'";

const storedQuestionsSchema = z.array(z.object({
  agentLastSeenAt: z.string().nullable(),
  answerText: z.string().nullable(),
  contentJson: z.string().nullable(),
  createdAt: z.string(),
  dispatchState: z.string().nullable(),
  id: z.string(),
  state: z.enum(["answered", "canceled", "failed"]).nullable(),
}));

/** Convert the rows of a list of questions. */
export function pageQuestionsFromRows(
  rows: readonly object[],
): readonly StoredPageQuestion[] {
  return storedQuestionsSchema.parse(rows);
}

/** Store the questions of pages in SQLite, or in D1. */
export function createSqlitePageQuestionRepository(
  batch: SqliteBatch,
): PageQuestionRepository {
  return {
    deleteExpired: async (now) => {
      await batch([
        statement(
          `DELETE FROM agent_dispatches WHERE id IN (
             SELECT id FROM artifact_page_questions WHERE expires_at <= ?
           )`,
          now,
        ),
        statement("DELETE FROM artifact_page_questions WHERE expires_at <= ?", now),
      ]);
    },

    discard: async (id) => {
      await batch([statement("DELETE FROM artifact_page_questions WHERE id = ?", id)]);
    },

    end: async ({answerText, expiresAt, id, state}) => {
      const [ended] = await batch([statement(
        `UPDATE artifact_page_questions
         SET state = ?, answer_text = ?, expires_at = ?
         WHERE id = ? AND state IS NULL
         RETURNING id`,
        state,
        answerText,
        expiresAt,
        id,
      )]);
      return ended?.length === 1;
    },

    list: async ({artifactId, principalId}, now) => {
      const [rows = []] = await batch([statement(
        `SELECT question.id AS id, question.created_at AS createdAt,
           question.state AS state, question.answer_text AS answerText,
           dispatch.content_json AS contentJson, dispatch.state AS dispatchState,
           agent.last_seen_at AS agentLastSeenAt
         FROM artifact_page_questions AS question
         LEFT JOIN agent_dispatches AS dispatch ON dispatch.id = question.id
         LEFT JOIN registered_agents AS agent ON agent.id = dispatch.agent_id
         WHERE question.artifact_id = ? AND question.principal_id = ?
           AND question.expires_at > ?
         ORDER BY question.created_at, question.id`,
        artifactId,
        principalId,
        now,
      )]);
      return pageQuestionsFromRows(rows);
    },

    open: async (
      {artifactId, createdAt, expiresAt, id, principalId},
      {maximumOpen, maximumRecent, recentSince},
    ) => {
      const owned = "artifact_id = ? AND principal_id = ?";
      const [stored] = await batch([statement(
        `INSERT INTO artifact_page_questions (
           id, artifact_id, principal_id, created_at, expires_at
         )
         SELECT ?, ?, ?, ?, ?
         WHERE (
           SELECT count(*) FROM artifact_page_questions
           WHERE ${owned} AND state IS NULL
         ) < ? AND (
           SELECT count(*) FROM artifact_page_questions
           WHERE ${owned} AND created_at > ?
         ) < ?
         ON CONFLICT (id) DO NOTHING
         RETURNING id`,
        id,
        artifactId,
        principalId,
        createdAt,
        expiresAt,
        artifactId,
        principalId,
        maximumOpen,
        artifactId,
        principalId,
        recentSince,
        maximumRecent,
      )]);
      return stored?.length === 1;
    },
  };
}
