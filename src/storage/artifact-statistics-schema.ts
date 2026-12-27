/**
 * The tables of the statistics for SQLite and Cloudflare D1, which runs SQLite.
 *
 * A member has one row for each artifact, and not one for each opening. The
 * openings through a public link have only a total, because the server must not
 * know who these people are.
 */
export const artifactStatisticsTableStatements = [
  `CREATE TABLE IF NOT EXISTS artifact_viewers (
    artifact_id TEXT NOT NULL REFERENCES artifacts(id),
    principal_id TEXT NOT NULL,
    views INTEGER NOT NULL CHECK (views > 0),
    last_viewed_at TEXT NOT NULL,
    PRIMARY KEY (artifact_id, principal_id)
  ) STRICT`,
  `CREATE TABLE IF NOT EXISTS artifact_public_views (
    artifact_id TEXT PRIMARY KEY REFERENCES artifacts(id),
    views INTEGER NOT NULL CHECK (views > 0)
  ) STRICT`,
  `CREATE TABLE IF NOT EXISTS installation_settings (
    name TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    changed_at TEXT NOT NULL,
    changed_by_principal_id TEXT NOT NULL
  ) STRICT`,
  `CREATE INDEX IF NOT EXISTS artifact_origins_template
    ON artifact_origins (template_artifact_id)`,
] as const;

/** The same tables in a shared Postgres database. */
export const postgresArtifactStatisticsTableStatements = [
  `CREATE TABLE artifact_viewers (
    installation_id TEXT NOT NULL,
    artifact_id TEXT NOT NULL,
    principal_id TEXT NOT NULL,
    views INTEGER NOT NULL CHECK (views > 0),
    last_viewed_at TEXT NOT NULL,
    PRIMARY KEY (installation_id, artifact_id, principal_id),
    FOREIGN KEY (installation_id, artifact_id)
      REFERENCES artifacts(installation_id, id)
  )`,
  `CREATE TABLE artifact_public_views (
    installation_id TEXT NOT NULL,
    artifact_id TEXT NOT NULL,
    views INTEGER NOT NULL CHECK (views > 0),
    PRIMARY KEY (installation_id, artifact_id),
    FOREIGN KEY (installation_id, artifact_id)
      REFERENCES artifacts(installation_id, id)
  )`,
  `CREATE TABLE installation_settings (
    installation_id TEXT NOT NULL REFERENCES artifact_installations(id),
    name TEXT NOT NULL,
    value TEXT NOT NULL,
    changed_at TEXT NOT NULL,
    changed_by_principal_id TEXT NOT NULL,
    PRIMARY KEY (installation_id, name)
  )`,
  `CREATE INDEX artifact_origins_template
    ON artifact_origins (installation_id, template_artifact_id)`,
] as const;
