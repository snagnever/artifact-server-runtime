/**
 * The generator table of SQLite and Cloudflare D1, which runs SQLite.
 *
 * A version has at most one row. Its files are JSON, because the server always
 * reads and replaces all of them together. The bytes are in the blob store.
 */
export const generatorTableStatements = [
  `CREATE TABLE IF NOT EXISTS artifact_generators (
    artifact_id TEXT NOT NULL REFERENCES artifacts(id),
    version_id TEXT NOT NULL REFERENCES versions(id),
    entry_path TEXT NOT NULL,
    command TEXT,
    files_json TEXT NOT NULL,
    warnings_json TEXT NOT NULL,
    saved_at TEXT NOT NULL,
    PRIMARY KEY (artifact_id, version_id)
  ) STRICT`,
] as const;

/** Each stored file of each generator, for the integrity check of SQLite and D1. */
export const generatorFileQuery = `
  SELECT generator.artifact_id AS artifactId,
    json_extract(file.value, '$.path') AS name,
    json_extract(file.value, '$.sha256') AS sha256,
    json_extract(file.value, '$.size') AS size
  FROM artifact_generators AS generator, json_each(generator.files_json) AS file
  ORDER BY generator.artifact_id, generator.version_id, name
`;

/** The same table in a shared Postgres database. */
export const postgresGeneratorTableStatement = `CREATE TABLE artifact_generators (
    installation_id TEXT NOT NULL,
    artifact_id TEXT NOT NULL,
    version_id TEXT NOT NULL,
    entry_path TEXT NOT NULL,
    command TEXT,
    files_json TEXT NOT NULL,
    warnings_json TEXT NOT NULL,
    saved_at TEXT NOT NULL,
    PRIMARY KEY (installation_id, artifact_id, version_id),
    FOREIGN KEY (installation_id, artifact_id)
      REFERENCES artifacts(installation_id, id)
  )`;
