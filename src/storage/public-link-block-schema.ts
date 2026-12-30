/** Build the table of the blocked public links and of the blocks that ended. */
const publicLinkBlockTable = (artifactReference: string, options: string) => [
  `CREATE TABLE IF NOT EXISTS public_link_blocks (
    id TEXT PRIMARY KEY,
    installation_id TEXT NOT NULL,
    artifact_id TEXT NOT NULL,
    source TEXT NOT NULL CHECK (source IN ('administrator', 'service')),
    blocked_by_principal_id TEXT,
    blocked_at TEXT NOT NULL,
    ended_by_principal_id TEXT,
    ended_at TEXT,
    ${artifactReference}
  )${options}`,
  `CREATE UNIQUE INDEX IF NOT EXISTS public_link_blocks_active
    ON public_link_blocks (installation_id, artifact_id) WHERE ended_at IS NULL`,
] as const;

/** The table of SQLite and of Cloudflare D1. */
export const publicLinkBlockTableStatements = publicLinkBlockTable(
  "FOREIGN KEY (artifact_id) REFERENCES artifacts(id)",
  " STRICT",
);

/** The same table in Postgres, which holds many installations. */
export const postgresPublicLinkBlockTableStatements = publicLinkBlockTable(
  "FOREIGN KEY (installation_id, artifact_id) REFERENCES artifacts(installation_id, id)",
  "",
);
