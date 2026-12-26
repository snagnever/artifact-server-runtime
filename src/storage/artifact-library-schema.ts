/**
 * The library tables of SQLite and Cloudflare D1, which runs SQLite.
 *
 * A folder and a pin are separate rows and not columns of `artifacts`, so a new
 * version or a restore cannot change them.
 */
export const artifactLibraryTableStatements = [
  `CREATE TABLE IF NOT EXISTS artifact_folders (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL REFERENCES projects(id),
    name TEXT NOT NULL,
    name_key TEXT NOT NULL,
    created_at TEXT NOT NULL,
    UNIQUE (project_id, name_key)
  ) STRICT`,
  `CREATE TABLE IF NOT EXISTS artifact_folder_items (
    artifact_id TEXT PRIMARY KEY REFERENCES artifacts(id),
    folder_id TEXT NOT NULL REFERENCES artifact_folders(id)
  ) STRICT`,
  `CREATE INDEX IF NOT EXISTS artifact_folder_items_folder
    ON artifact_folder_items (folder_id)`,
  `CREATE TABLE IF NOT EXISTS artifact_folder_actions (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL REFERENCES projects(id),
    folder_id TEXT NOT NULL,
    folder_name TEXT NOT NULL,
    action TEXT NOT NULL CHECK (action IN ('create', 'delete', 'rename')),
    principal_id TEXT NOT NULL,
    authorized_by_principal_id TEXT,
    created_at TEXT NOT NULL
  ) STRICT`,
  `CREATE TABLE IF NOT EXISTS artifact_pins (
    principal_id TEXT NOT NULL,
    artifact_id TEXT NOT NULL REFERENCES artifacts(id),
    pinned_at TEXT NOT NULL,
    PRIMARY KEY (principal_id, artifact_id)
  ) STRICT`,
  `CREATE INDEX IF NOT EXISTS artifact_pins_artifact
    ON artifact_pins (artifact_id)`,
] as const;
