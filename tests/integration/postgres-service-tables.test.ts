import {Redacted} from "effect";
import {afterEach, expect, test} from "vitest";
import {z} from "zod";

import {PostgresDatabase} from "../../src/storage/postgres-database.js";
import {createPostgresDocumentStorage} from "../support/postgres-document-storage.js";

type Storage = Awaited<ReturnType<typeof createPostgresDocumentStorage>>;

/** What the migrations 41 to 48 of an earlier version added for the hosted service. */
const earlierSchema = `
  CREATE TABLE accounts (id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE);
  CREATE TABLE account_logins (
    provider TEXT, subject TEXT, account_id TEXT NOT NULL REFERENCES accounts(id),
    PRIMARY KEY (provider, subject)
  );
  CREATE TABLE account_login_attempts (state_digest TEXT PRIMARY KEY);
  CREATE TABLE account_sessions (
    token_digest TEXT PRIMARY KEY, account_id TEXT NOT NULL REFERENCES accounts(id)
  );
  CREATE TABLE workspaces (
    installation_id TEXT PRIMARY KEY REFERENCES artifact_installations(id),
    creator_account_id TEXT REFERENCES accounts(id)
  );
  CREATE TABLE workspace_entry_codes (
    code_digest TEXT PRIMARY KEY,
    account_session_digest TEXT NOT NULL REFERENCES account_sessions(token_digest),
    installation_id TEXT NOT NULL REFERENCES workspaces(installation_id)
  );
  CREATE TABLE workspace_invitations (
    installation_id TEXT NOT NULL REFERENCES workspaces(installation_id), id TEXT NOT NULL,
    PRIMARY KEY (installation_id, id)
  );
  CREATE TABLE public_link_reports (
    installation_id TEXT NOT NULL, id TEXT NOT NULL, artifact_id TEXT NOT NULL,
    PRIMARY KEY (installation_id, id),
    FOREIGN KEY (installation_id, artifact_id) REFERENCES artifacts(installation_id, id)
  );
  ALTER TABLE application_sessions
    ADD CONSTRAINT application_sessions_account_session_digest_fkey
    FOREIGN KEY (account_session_digest) REFERENCES account_sessions(token_digest);
  CREATE INDEX application_sessions_account ON application_sessions (account_session_digest);
  CREATE INDEX versions_content_token ON versions (content_token);
  CREATE INDEX content_sessions_token_digest ON content_sessions (token_digest);
  CREATE INDEX installation_members_email ON installation_members (email);
  CREATE FUNCTION service_person_workspaces(address TEXT) RETURNS TABLE (installation_id TEXT)
    LANGUAGE sql AS 'SELECT installation_id FROM installation_members WHERE email = address';
  ALTER TABLE artifacts ENABLE ROW LEVEL SECURITY;
  CREATE POLICY installation_rows ON artifacts USING (installation_id = 'none');
  ALTER TABLE workspaces ENABLE ROW LEVEL SECURITY;
  CREATE POLICY installation_rows ON workspaces USING (installation_id = 'none');
  DROP TABLE ai_connections;
  DELETE FROM artifact_server_postgres_migrations WHERE migration_id >= 49;`;

/** Each column, rule, index, function, and policy of a database. */
const describeSchema = (storage: Storage) => storage.rows(`
  SELECT 'column' AS kind, table_name || '.' || column_name AS name,
    concat_ws(' ', data_type, is_nullable, column_default) AS value
  FROM information_schema.columns WHERE table_schema = 'public'
  UNION ALL
  SELECT 'constraint', conrelid::regclass || '.' || conname, pg_get_constraintdef(oid)
  FROM pg_constraint WHERE connamespace = 'public'::regnamespace
  UNION ALL
  SELECT 'index', indexname, indexdef FROM pg_indexes WHERE schemaname = 'public'
  UNION ALL
  SELECT 'function', proname, prosrc FROM pg_proc WHERE pronamespace = 'public'::regnamespace
  UNION ALL
  SELECT 'policy', tablename || '.' || policyname, qual FROM pg_policies
  UNION ALL
  SELECT 'row security', relname, relrowsecurity::text FROM pg_class
  WHERE relnamespace = 'public'::regnamespace AND relkind = 'r'
  ORDER BY kind, name, value`);

const closers: (() => Promise<void>)[] = [];

afterEach(async () => {
  await Promise.all(closers.splice(0).map((close) => close()));
});

async function openStorage(): Promise<Storage> {
  const storage = await createPostgresDocumentStorage(
    z.string().parse(process.env["ARTIFACT_SERVER_TEST_DATABASE_URL"]),
  );
  closers.push(() => storage.close());
  await storage.execute(`DO $$ BEGIN
    INSERT INTO artifact_installations VALUES ('kept', '2026-01-01T00:00:00.000Z');
    INSERT INTO installation_members (
      installation_id, id, email, display_name, role, status, created_at, updated_at
    ) VALUES ('kept', 'mbr_kept', 'kept@example.test', 'Kept', 'owner', 'active',
      '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z');
  END $$`);
  return storage;
}

async function migrate(storage: Storage): Promise<void> {
  const database = await PostgresDatabase.open({
    maxConnections: 1,
    url: Redacted.make(storage.databaseUrl),
  }, "apply");
  await database.close();
}

const member = [{email: "kept@example.test"}];
const readMembers = (storage: Storage) =>
  storage.rows("SELECT email FROM installation_members");

test("WSP-008-B: an upgraded installation on Postgres loses the empty tables of the hosted service, keeps its rows, and has the schema of a new one", async () => {
  const storage = await openStorage();
  const newSchema = await describeSchema(storage);
  await storage.execute(`DO $do$ BEGIN ${earlierSchema} END $do$`);
  expect(await describeSchema(storage)).not.toEqual(newSchema);
  await migrate(storage);
  expect(await describeSchema(storage)).toEqual(newSchema);
  expect(await readMembers(storage)).toEqual(member);
});

test("the migration of an installation changes nothing in a database of the hosted service", async () => {
  const storage = await openStorage();
  await storage.execute(`DO $do$ BEGIN ${earlierSchema}
    INSERT INTO accounts VALUES ('acc_one', 'one@example.test');
  END $do$`);
  const before = await describeSchema(storage);
  await migrate(storage);
  // A later migration of each installation adds this table.
  await storage.execute("DROP TABLE ai_connections");
  expect(await describeSchema(storage)).toEqual(before);
  expect(await storage.rows("SELECT id FROM accounts")).toEqual([{id: "acc_one"}]);
  expect(await readMembers(storage)).toEqual(member);
});
