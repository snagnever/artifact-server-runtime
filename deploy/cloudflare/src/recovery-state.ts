import {createHash} from "node:crypto";

interface NamedQuery {
  readonly name: string;
  readonly sql: string;
}

/** Presence and events live for one minute at most, so a restored copy can lose them. */
export const temporaryTables: readonly string[] = [
  "artifact_page_events",
  "artifact_presence",
];

const stateQueries: readonly NamedQuery[] = [
  {name: "artifact_server_schema", sql: "SELECT * FROM artifact_server_schema ORDER BY component"},
  {name: "projects", sql: "SELECT * FROM projects ORDER BY id"},
  {
    name: "project_people",
    sql: "SELECT * FROM project_people ORDER BY installation_id, project_id, principal_id",
  },
  {name: "project_access_actions", sql: "SELECT * FROM project_access_actions ORDER BY id"},
  {name: "artifacts", sql: "SELECT * FROM artifacts ORDER BY id"},
  {name: "versions", sql: "SELECT * FROM versions ORDER BY id"},
  {name: "manifest_entries", sql: "SELECT * FROM manifest_entries ORDER BY version_id, path"},
  {name: "artifact_tags", sql: "SELECT * FROM artifact_tags ORDER BY artifact_id, tag"},
  {name: "artifact_folders", sql: "SELECT * FROM artifact_folders ORDER BY id"},
  {name: "artifact_folder_items", sql: "SELECT * FROM artifact_folder_items ORDER BY artifact_id"},
  {name: "artifact_folder_actions", sql: "SELECT * FROM artifact_folder_actions ORDER BY id"},
  {name: "artifact_origins", sql: "SELECT * FROM artifact_origins ORDER BY artifact_id"},
  {name: "artifact_templates", sql: "SELECT * FROM artifact_templates ORDER BY artifact_id"},
  {name: "artifact_page_reports", sql: "SELECT * FROM artifact_page_reports ORDER BY artifact_id"},
  {name: "project_design_systems", sql: "SELECT * FROM project_design_systems ORDER BY project_id"},
  {name: "artifact_viewers", sql: "SELECT * FROM artifact_viewers ORDER BY artifact_id, principal_id"},
  {name: "artifact_public_views", sql: "SELECT * FROM artifact_public_views ORDER BY artifact_id"},
  {name: "ai_connections", sql: "SELECT * FROM ai_connections ORDER BY principal_id, app"},
  {name: "installation_settings", sql: "SELECT * FROM installation_settings ORDER BY name"},
  {name: "blob_removals", sql: "SELECT * FROM blob_removals ORDER BY sha256"},
  {name: "artifact_generators", sql: "SELECT * FROM artifact_generators ORDER BY artifact_id, version_id"},
  {name: "artifact_pins", sql: "SELECT * FROM artifact_pins ORDER BY principal_id, artifact_id"},
  {name: "comment_watches", sql: "SELECT * FROM comment_watches ORDER BY agent_id, artifact_id"},
  {name: "comment_watch_items", sql: "SELECT * FROM comment_watch_items ORDER BY agent_id, artifact_id, comment_id"},
  {name: "public_link_blocks", sql: "SELECT * FROM public_link_blocks ORDER BY id"},
  {name: "comment_mentions", sql: "SELECT * FROM comment_mentions ORDER BY comment_id, kind, target"},
  {name: "artifact_runtime", sql: "SELECT * FROM artifact_runtime ORDER BY artifact_id"},
  {name: "artifact_files", sql: "SELECT * FROM artifact_files ORDER BY artifact_id, file_id"},
  {name: "artifact_runtime_changes", sql: "SELECT * FROM artifact_runtime_changes ORDER BY project_id, idempotency_key"},
  {name: "artifact_document_batches", sql: "SELECT * FROM artifact_document_batches ORDER BY artifact_id, principal_id, idempotency_key"},
  {name: "artifact_document_write_counts", sql: "SELECT * FROM artifact_document_write_counts ORDER BY artifact_id, principal_id"},
  {name: "artifact_collection_revisions", sql: "SELECT * FROM artifact_collection_revisions ORDER BY artifact_id, scope, owner_principal_id, collection"},
  {name: "artifact_page_questions", sql: "SELECT * FROM artifact_page_questions ORDER BY id"},
  {name: "artifact_visitors", sql: "SELECT * FROM artifact_visitors ORDER BY artifact_id, principal_id"},
  {name: "idempotency_records", sql: "SELECT * FROM idempotency_records ORDER BY project_id, idempotency_key"},
  {name: "actions", sql: "SELECT * FROM actions ORDER BY id"},
  {name: "staged_uploads", sql: "SELECT * FROM staged_uploads ORDER BY id"},
  {name: "staged_upload_files", sql: "SELECT * FROM staged_upload_files ORDER BY upload_id, storage_token"},
  {name: "content_bootstraps", sql: "SELECT * FROM content_bootstraps ORDER BY token_digest"},
  {name: "content_sessions", sql: "SELECT * FROM content_sessions ORDER BY token_digest"},
  {name: "installation_members", sql: "SELECT * FROM installation_members ORDER BY id"},
  {name: "external_identities", sql: "SELECT * FROM external_identities ORDER BY provider, subject"},
  {name: "application_sessions", sql: "SELECT * FROM application_sessions ORDER BY id"},
  {name: "git_history_provider_identity", sql: "SELECT * FROM git_history_provider_identity ORDER BY installation_id"},
  {name: "git_history_project_settings", sql: "SELECT * FROM git_history_project_settings ORDER BY project_id"},
  {name: "git_history_repositories", sql: "SELECT * FROM git_history_repositories ORDER BY artifact_id"},
  {name: "git_history_jobs", sql: "SELECT * FROM git_history_jobs ORDER BY id"},
  {name: "git_history_mappings", sql: "SELECT * FROM git_history_mappings ORDER BY installation_id, project_id, artifact_id, version_id"},
  {name: "git_history_budget_reservations", sql: "SELECT * FROM git_history_budget_reservations ORDER BY job_id"},
  {name: "managed_api_keys", sql: "SELECT * FROM managed_api_keys ORDER BY id"},
  {name: "login_attempts", sql: "SELECT * FROM login_attempts ORDER BY state_digest"},
  {name: "mutation_checks", sql: "SELECT * FROM mutation_checks ORDER BY id"},
  {name: "registered_agents", sql: "SELECT * FROM registered_agents ORDER BY id"},
  {name: "agent_dispatches", sql: "SELECT * FROM agent_dispatches ORDER BY id"},
  {name: "comment_threads", sql: "SELECT * FROM comment_threads ORDER BY id"},
  {name: "comment_replies", sql: "SELECT * FROM comment_replies ORDER BY id"},
];

/** One page holds at most this many documents of up to 256 KiB each. */
const documentsPerPage = 40;

const documentKeyColumns = [
  "artifact_id",
  "scope",
  "owner_principal_id",
  "collection",
  "document_id",
] as const;

type DocumentRow = Readonly<Record<(typeof documentKeyColumns)[number], string>>;

interface TableDigest {
  readonly name: string;
  readonly rows: number;
  readonly sha256: string;
}

/** The digest of every stored row, and the number of rows of each table. */
export interface StateDigest {
  readonly digest: string;
  readonly tableRows: Readonly<Record<string, number>>;
}

/** Digest every table with lasting rows, so that a restored database can match its source. */
export async function readStateDigest(database: D1Database): Promise<StateDigest> {
  const tables = await Promise.all([
    ...stateQueries.map(async ({name, sql}): Promise<TableDigest> => {
      const {results} = await database.prepare(sql).all();
      return {
        name,
        rows: results.length,
        sha256: sha256(JSON.stringify(results)),
      };
    }),
    readDocumentDigest(database),
  ]);
  return {
    digest: sha256(JSON.stringify(tables)),
    tableRows: Object.fromEntries(tables.map(({name, rows}) => [name, rows])),
  };
}

/** Read the documents in pages, because all of them can exceed the memory. */
async function readDocumentDigest(database: D1Database): Promise<TableDigest> {
  const hash = createHash("sha256");
  const key = documentKeyColumns.join(", ");
  const statement = database.prepare(`
    SELECT * FROM artifact_documents
    WHERE (${key}) > (?, ?, ?, ?, ?)
    ORDER BY ${key}
    LIMIT ${documentsPerPage}
  `);
  const digestFrom = async (
    after: readonly string[],
    counted: number,
  ): Promise<number> => {
    const {results} = await statement.bind(...after).all<DocumentRow>();
    for (const row of results) hash.update(`${JSON.stringify(row)}\n`);
    const rows = counted + results.length;
    const last = results.at(-1);
    return last === undefined || results.length < documentsPerPage
      ? rows
      : digestFrom(documentKeyColumns.map((column) => last[column]), rows);
  };
  const rows = await digestFrom(documentKeyColumns.map(() => ""), 0);
  return {name: "artifact_documents", rows, sha256: hash.digest("hex")};
}

function sha256(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}
