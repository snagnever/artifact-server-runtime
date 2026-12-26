/**
 * The table of uploaded files for SQLite and Cloudflare D1, which runs SQLite.
 *
 * As for documents, triggers count every file in the row of its artifact, and
 * the CHECK constraints of that row refuse a file above the limits.
 */

/**
 * Add the counters and limits to `artifact_runtime`. Run these statements in
 * one transaction, and only if the table has no `file_count` column.
 */
export const uploadedFileCounterStatements = [
  `ALTER TABLE artifact_runtime ADD COLUMN file_count
    INTEGER NOT NULL DEFAULT 0 CHECK (file_count >= 0)`,
  `ALTER TABLE artifact_runtime ADD COLUMN file_bytes
    INTEGER NOT NULL DEFAULT 0 CHECK (file_bytes >= 0)`,
  `ALTER TABLE artifact_runtime ADD COLUMN maximum_file_count
    INTEGER NOT NULL DEFAULT 0
    CONSTRAINT artifact_runtime_file_count_quota
    CHECK (file_count <= maximum_file_count)`,
  `ALTER TABLE artifact_runtime ADD COLUMN maximum_file_bytes
    INTEGER NOT NULL DEFAULT 0
    CONSTRAINT artifact_runtime_file_bytes_quota
    CHECK (file_bytes <= maximum_file_bytes)`,
] as const;

/**
 * Create the table, unless it exists. A row with `upload_expires_at` is a
 * reservation that waits for the bytes of its file.
 */
export const uploadedFileTableStatements = [
  `CREATE TABLE IF NOT EXISTS artifact_files (
    artifact_id TEXT NOT NULL REFERENCES artifact_runtime(artifact_id),
    file_id TEXT NOT NULL,
    name TEXT NOT NULL,
    media_type TEXT NOT NULL,
    size_bytes INTEGER NOT NULL CHECK (size_bytes >= 0),
    sha256 TEXT NOT NULL,
    author_principal_id TEXT NOT NULL,
    created_at TEXT NOT NULL,
    upload_expires_at TEXT,
    upload_grant_digest TEXT,
    PRIMARY KEY (artifact_id, file_id),
    FOREIGN KEY (artifact_id, author_principal_id)
      REFERENCES artifact_visitors(artifact_id, principal_id),
    CHECK (upload_grant_digest IS NULL OR upload_expires_at IS NOT NULL)
  ) STRICT`,
  `CREATE INDEX IF NOT EXISTS artifact_files_newest
    ON artifact_files (artifact_id, created_at DESC, file_id DESC)`,
  `CREATE TRIGGER IF NOT EXISTS artifact_files_count_insert
    AFTER INSERT ON artifact_files
    BEGIN
      UPDATE artifact_runtime
      SET file_count = file_count + 1,
        file_bytes = file_bytes + NEW.size_bytes
      WHERE artifact_id = NEW.artifact_id;
    END`,
  `CREATE TRIGGER IF NOT EXISTS artifact_files_count_delete
    AFTER DELETE ON artifact_files
    BEGIN
      UPDATE artifact_runtime
      SET file_count = file_count - 1,
        file_bytes = file_bytes - OLD.size_bytes
      WHERE artifact_id = OLD.artifact_id;
    END`,
] as const;
