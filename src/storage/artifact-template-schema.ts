/**
 * The template tables of SQLite and Cloudflare D1, which runs SQLite.
 *
 * The mark is a separate row and not a column of `artifacts`, so a new version
 * or a restore cannot change it.
 */
export const artifactTemplateTableStatements = [
  `CREATE TABLE IF NOT EXISTS artifact_templates (
    artifact_id TEXT PRIMARY KEY REFERENCES artifacts(id),
    description TEXT NOT NULL,
    marked_at TEXT NOT NULL
  ) STRICT`,
  `CREATE TABLE IF NOT EXISTS artifact_origins (
    artifact_id TEXT PRIMARY KEY REFERENCES artifacts(id),
    template_artifact_id TEXT NOT NULL REFERENCES artifacts(id),
    template_version_id TEXT NOT NULL REFERENCES versions(id)
  ) STRICT`,
] as const;
