/**
 * The AI apps that used the MCP server for each person, for SQLite and for
 * Cloudflare D1, which runs SQLite. One row for each app, and not for each request.
 */
export const aiConnectionTableStatements = [
  `CREATE TABLE IF NOT EXISTS ai_connections (
    principal_id TEXT NOT NULL,
    app TEXT NOT NULL,
    first_connected_at TEXT NOT NULL,
    last_connected_at TEXT NOT NULL,
    PRIMARY KEY (principal_id, app)
  ) STRICT`,
] as const;

/** The same table in a shared Postgres database. */
export const postgresAiConnectionTableStatement = `CREATE TABLE ai_connections (
  installation_id TEXT NOT NULL REFERENCES artifact_installations(id),
  principal_id TEXT NOT NULL,
  app TEXT NOT NULL,
  first_connected_at TEXT NOT NULL,
  last_connected_at TEXT NOT NULL,
  PRIMARY KEY (installation_id, principal_id, app)
)`;
