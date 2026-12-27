/**
 * The design system table of SQLite and Cloudflare D1, which runs SQLite.
 *
 * The project is the key, because a project has at most one design system.
 */
export const designSystemTableStatements = [
  `CREATE TABLE IF NOT EXISTS project_design_systems (
    project_id TEXT PRIMARY KEY REFERENCES projects(id),
    artifact_id TEXT NOT NULL REFERENCES artifacts(id),
    chosen_at TEXT NOT NULL
  ) STRICT`,
] as const;

/** The same table in a shared Postgres database. */
export const postgresDesignSystemTableStatement = `CREATE TABLE project_design_systems (
    installation_id TEXT NOT NULL,
    project_id TEXT NOT NULL,
    artifact_id TEXT NOT NULL,
    chosen_at TEXT NOT NULL,
    PRIMARY KEY (installation_id, project_id),
    FOREIGN KEY (installation_id, project_id)
      REFERENCES projects(installation_id, id),
    FOREIGN KEY (installation_id, artifact_id)
      REFERENCES artifacts(installation_id, id)
  )`;
