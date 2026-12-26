/**
 * The temporary tables of presence and events for SQLite and Cloudflare D1.
 * No expired row is read, so a restored copy of them has no effect.
 */
export const pagePresenceTableStatements = [
  `CREATE TABLE IF NOT EXISTS artifact_presence (
    artifact_id TEXT NOT NULL REFERENCES artifact_runtime(artifact_id),
    principal_id TEXT NOT NULL,
    visitor_id TEXT NOT NULL,
    state_json TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    PRIMARY KEY (artifact_id, principal_id)
  ) STRICT`,
  `CREATE INDEX IF NOT EXISTS artifact_presence_expiry
    ON artifact_presence (expires_at)`,
  // The number of a deleted event must not return, so the key counts on.
  `CREATE TABLE IF NOT EXISTS artifact_page_events (
    number INTEGER PRIMARY KEY AUTOINCREMENT,
    artifact_id TEXT NOT NULL REFERENCES artifact_runtime(artifact_id),
    principal_id TEXT NOT NULL,
    visitor_id TEXT NOT NULL,
    page TEXT NOT NULL,
    topic TEXT NOT NULL,
    value_json TEXT NOT NULL,
    expires_at TEXT NOT NULL
  ) STRICT`,
  `CREATE INDEX IF NOT EXISTS artifact_page_events_order
    ON artifact_page_events (artifact_id, number)`,
  `CREATE INDEX IF NOT EXISTS artifact_page_events_expiry
    ON artifact_page_events (expires_at)`,
] as const;
