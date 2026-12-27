/**
 * The page report table of SQLite and Cloudflare D1, which runs SQLite.
 *
 * An artifact has one row, because only the report of its current version is
 * useful. The report of a new version replaces it.
 */
export const pageReportTableStatements = [
  `CREATE TABLE IF NOT EXISTS artifact_page_reports (
    artifact_id TEXT PRIMARY KEY REFERENCES artifacts(id),
    version_id TEXT NOT NULL REFERENCES versions(id),
    errors_json TEXT NOT NULL,
    opened_at TEXT NOT NULL
  ) STRICT`,
] as const;

/** The same table in a shared Postgres database. */
export const postgresPageReportTableStatement = `CREATE TABLE artifact_page_reports (
    installation_id TEXT NOT NULL,
    artifact_id TEXT NOT NULL,
    version_id TEXT NOT NULL,
    errors_json TEXT NOT NULL,
    opened_at TEXT NOT NULL,
    PRIMARY KEY (installation_id, artifact_id),
    FOREIGN KEY (installation_id, artifact_id)
      REFERENCES artifacts(installation_id, id)
  )`;
