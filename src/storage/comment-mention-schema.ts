/** Build the table of the mentions in comments. */
const commentMentionTable = (threadReference: string, options: string) => [
  `CREATE TABLE IF NOT EXISTS comment_mentions (
    installation_id TEXT NOT NULL,
    comment_id TEXT NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('agent', 'member')),
    target TEXT NOT NULL,
    label TEXT NOT NULL,
    thread_id TEXT NOT NULL,
    artifact_id TEXT NOT NULL,
    created_at TEXT NOT NULL,
    read_at TEXT,
    dispatch_id TEXT,
    PRIMARY KEY (installation_id, comment_id, kind, target),
    ${threadReference}
  )${options}`,
  `CREATE INDEX IF NOT EXISTS comment_mentions_target
    ON comment_mentions (installation_id, kind, target, created_at)`,
  `CREATE INDEX IF NOT EXISTS comment_mentions_artifact
    ON comment_mentions (installation_id, artifact_id, created_at)`,
  `CREATE INDEX IF NOT EXISTS comment_mentions_thread
    ON comment_mentions (thread_id)`,
] as const;

/**
 * The mentions of SQLite and of Cloudflare D1. A comment that a person deletes
 * has no mention: the thread deletes its rows, and each read needs the reply.
 */
export const commentMentionTableStatements = commentMentionTable(
  "FOREIGN KEY (thread_id) REFERENCES comment_threads(id) ON DELETE CASCADE",
  " STRICT",
);

/** The same table in Postgres, which holds many installations. */
export const postgresCommentMentionTableStatements = commentMentionTable(
  "FOREIGN KEY (installation_id, thread_id) REFERENCES comment_threads(installation_id, id) ON DELETE CASCADE",
  "",
);
