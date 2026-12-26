/**
 * The comment subscriptions of SQLite and Cloudflare D1, which runs SQLite.
 *
 * An item with a `notice_id` belongs to the claimed notice of its watch. The
 * other items of a watch are its one open notice.
 */
export const commentWatchTableStatements = [
  `CREATE TABLE IF NOT EXISTS comment_watches (
    agent_id TEXT NOT NULL REFERENCES registered_agents(id) ON DELETE CASCADE,
    artifact_id TEXT NOT NULL REFERENCES artifacts(id),
    principal_id TEXT NOT NULL,
    created_at TEXT NOT NULL,
    more_comments INTEGER NOT NULL DEFAULT 0,
    notice_id TEXT UNIQUE,
    notice_more_comments INTEGER NOT NULL DEFAULT 0,
    lease_expires_at TEXT,
    PRIMARY KEY (agent_id, artifact_id)
  ) STRICT`,
  `CREATE INDEX IF NOT EXISTS comment_watches_artifact
    ON comment_watches (artifact_id)`,
  `CREATE TABLE IF NOT EXISTS comment_watch_items (
    agent_id TEXT NOT NULL,
    artifact_id TEXT NOT NULL,
    comment_id TEXT NOT NULL,
    thread_id TEXT NOT NULL REFERENCES comment_threads(id) ON DELETE CASCADE,
    created_at TEXT NOT NULL,
    notice_id TEXT,
    PRIMARY KEY (agent_id, artifact_id, comment_id),
    FOREIGN KEY (agent_id, artifact_id)
      REFERENCES comment_watches(agent_id, artifact_id) ON DELETE CASCADE
  ) STRICT`,
  `CREATE INDEX IF NOT EXISTS comment_watch_items_thread
    ON comment_watch_items (thread_id)`,
] as const;
