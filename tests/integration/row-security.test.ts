import {execFile} from "node:child_process";
import {randomUUID} from "node:crypto";
import {promisify} from "node:util";

import {Effect, Redacted} from "effect";
import {SqlClient} from "effect/unstable/sql/SqlClient";
import {afterAll, afterEach, beforeAll, describe, expect, test} from "vitest";
import {z} from "zod";

import {PostgresArtifactRepository} from
  "../../src/storage/postgres-artifact-repository.js";
import {PostgresDatabase} from "../../src/storage/postgres-database.js";
import {PostgresIdentityRepository} from
  "../../src/storage/postgres-identity-repository.js";
import {PostgresWorkspaceCatalog} from
  "../../src/storage/postgres-workspace-catalog.js";
import type {DocumentStorage} from "../support/document-storage.js";
import {createPostgresDocumentStorage} from
  "../support/postgres-document-storage.js";
import {limitedDatabaseUrl} from "../support/postgres-service-role.js";

const run = promisify(execFile);

/** The rows of the service, which a query without a workspace can read. */
const serviceTables: ReadonlySet<string> = new Set(["workspace_entry_codes", "workspaces"]);
/** The code of Postgres for a missing right, and for a row that a policy refuses. */
const notPermitted = "42501";
const divisionByZero = "22012";

describe.sequential("the second barrier in Postgres", () => {
  let limitedUrl: string;
  let storage: DocumentStorage & {readonly databaseUrl: string};
  let tables: readonly string[];
  let workspaces: readonly [string, string];
  const closers: (() => Promise<void>)[] = [];

  beforeAll(async () => {
    storage = await createPostgresDocumentStorage(
      z.string().parse(process.env["ARTIFACT_SERVER_TEST_DATABASE_URL"]),
    );
    limitedUrl = await limitedDatabaseUrl(storage.databaseUrl);
    const catalog = new PostgresWorkspaceCatalog(await connect(limitedUrl));
    const create = async (name: string) => (await catalog.create({
      name, now: new Date(), ownerEmail: `${name}@example.test`,
    })).installationId;
    workspaces = [await create("first"), await create("second")];
    tables = (await storage.rows(
      `SELECT table_name AS name FROM information_schema.columns
       WHERE table_schema = 'public' AND column_name = 'installation_id'
       ORDER BY table_name`,
    )).map(({name}) => z.string().parse(name));
    // One row of each workspace in each table that needs only simple values.
    await storage.execute(`INSERT INTO installation_members (
        installation_id, id, email, display_name, role, status, created_at, updated_at
      ) SELECT installation_id, 'mbr_' || name, name || '@example.test', name,
        'owner', 'active', created_at, created_at FROM workspaces`);
  });

  afterEach(closeAll);

  afterAll(async () => {
    await closeAll();
    await storage.close();
  });

  test("WSP-004-B: two workspaces work at the same time on one connection of a role that Postgres limits", async () => {
    const pool = await connect(limitedUrl, 1);
    await expect(pool.requireRowSecurity()).resolves.toBeUndefined();
    const opened = await Promise.all(workspaces.map(async (id) => {
      const database = await pool.forInstallation(id);
      expect(database).not.toBe(pool);
      return {
        id,
        identity: new PostgresIdentityRepository(database, id),
        repository: await PostgresArtifactRepository.open(database, id),
      };
    }));
    const seen = await Promise.all(Array.from({length: 40}, async (_, index) => {
      const workspace = opened[index % 2];
      if (workspace === undefined) throw new Error("No workspace is open.");
      const [members, projects] = await Promise.all([
        workspace.identity.listMembers(workspace.id),
        workspace.repository.listProjects({kind: "all"}),
      ]);
      return [members.map(({email}) => email), projects.map(({name}) => name)];
    }));
    expect(seen).toEqual(Array.from({length: 40}, (_, index) => [
      [index % 2 === 0 ? "first@example.test" : "second@example.test"],
      ["General"],
    ]));

    // The owner of the tables has no limits, so a standalone server is as before.
    const owner = await connect(storage.databaseUrl);
    expect(await owner.forInstallation(workspaces[0])).toBe(owner);
  });

  test("WSP-004-F: Postgres hides the rows of another workspace, also from a query without its filter", async () => {
    const pool = await connect(limitedUrl, 1);
    const own = await pool.forInstallation(workspaces[0]);
    const count = (database: PostgresDatabase, table: string, clause = "") =>
      query(database, `SELECT count(*)::int AS found FROM ${table} ${clause}`);
    const none = [{found: 0}];
    const hidden = tables.filter((table) => !serviceTables.has(table));
    expect(hidden.length).toBeGreaterThan(50);

    // Without a workspace, a query reads and changes no row.
    expect(await storage.rows("SELECT count(*)::int AS found FROM installation_members"))
      .toEqual([{found: 2}]);
    for (const table of hidden) {
      // eslint-disable-next-line no-await-in-loop -- The pool has one connection.
      expect([table, await count(pool, table)]).toEqual([table, none]);
      // eslint-disable-next-line no-await-in-loop -- The pool has one connection.
      expect([table, await query(pool, `DELETE FROM ${table} RETURNING 1 AS gone`)])
        .toEqual([table, []]);
    }
    expect(await count(pool, "artifact_installations")).toEqual(none);
    expect(await refusal(query(pool, insertProject(workspaces[0])))).toBe(notPermitted);

    // With a workspace, a query without the filter gets only the own rows.
    for (const table of tables) {
      expect([
        table,
        // eslint-disable-next-line no-await-in-loop -- The pool has one connection.
        await count(own, table, `WHERE installation_id <> '${workspaces[0]}'`),
      ]).toEqual([table, none]);
    }
    expect(await query(own, "SELECT email FROM installation_members"))
      .toEqual([{email: "first@example.test"}]);
    expect(await query(own, "SELECT name FROM workspaces")).toEqual([{name: "first"}]);
    expect(await query(own, "SELECT id FROM artifact_installations"))
      .toEqual([{id: workspaces[0]}]);
    expect(await query(own, "UPDATE installation_members SET display_name = 'x' RETURNING id"))
      .toEqual([{id: "mbr_first"}]);
    expect(await refusal(query(own, insertProject(workspaces[1])))).toBe(notPermitted);
    expect(await refusal(
      query(own, `UPDATE projects SET installation_id = '${workspaces[1]}'`),
    )).toBe(notPermitted);

    // The next transaction of the same connection does not get the value.
    expect(await count(pool, "projects")).toEqual(none);
    expect(await refusal(own.run(Effect.gen(function*() {
      const sql = yield* SqlClient;
      yield* sql.withTransaction(Effect.andThen(
        sql.unsafe("SELECT 1 FROM projects"),
        sql.unsafe("SELECT 1 / 0"),
      ));
    })))).toBe(divisionByZero);
    expect(await count(pool, "projects")).toEqual(none);
    expect(await query(pool, "SELECT count(*)::int AS found FROM workspaces"))
      .toEqual([{found: 2}]);
  });

  test("the role of the service on Postgres cannot remove its limits", async () => {
    const pool = await connect(limitedUrl);
    for (const statement of [
      "ALTER TABLE projects DISABLE ROW LEVEL SECURITY",
      "DROP POLICY installation_rows ON projects",
      "CREATE TABLE copied (installation_id TEXT)",
      "DELETE FROM artifact_server_postgres_migrations",
      "TRUNCATE projects",
    ]) {
      // eslint-disable-next-line no-await-in-loop -- Each statement is one attempt.
      expect([statement, await refusal(query(pool, statement))]).toEqual([statement, notPermitted]);
    }
    expect(await refusal(pool.run(Effect.gen(function*() {
      const sql = yield* SqlClient;
      yield* sql.withTransaction(Effect.andThen(
        sql.unsafe("SET LOCAL row_security = off"),
        sql.unsafe("SELECT id FROM projects"),
      ));
    })))).toBe(notPermitted);
  });

  test("the service on Postgres refuses a role without limits, a table without a policy, and a table without a grant", async () => {
    const owner = await connect(storage.databaseUrl);
    await expect(owner.requireRowSecurity()).rejects.toThrow(/can read the rows of each workspace/u);

    const pool = await connect(limitedUrl);
    await storage.execute("CREATE TABLE notes (installation_id TEXT NOT NULL)");
    closers.push(() => storage.execute("DROP TABLE notes"));
    await expect(pool.requireRowSecurity()).rejects.toThrow(/example notes/u);
    await storage.execute("ALTER TABLE notes ENABLE ROW LEVEL SECURITY");
    await expect(pool.requireRowSecurity()).rejects.toThrow(/example notes/u);
    await storage.execute(
      "CREATE POLICY own ON notes USING (installation_id = current_setting('artifact_server.installation_id', true))",
    );
    await expect(pool.requireRowSecurity()).rejects.toThrow(/grant-role/u);
    await limitedDatabaseUrl(storage.databaseUrl);
    await expect(pool.requireRowSecurity()).resolves.toBeUndefined();
  });

  test("the command grant-role on Postgres accepts only a role that has limits", async () => {
    const role = `Service "${randomUUID()}"`;
    const quoted = `"${role.replaceAll('"', '""')}"`;
    const grant = async (name: string) => {
      try {
        const {stdout} = await run(
          process.execPath,
          ["dist/cli/main.js", "workspace", "grant-role", name],
          {env: {
            ...process.env,
            ARTIFACT_SERVER_CONTENT_DOMAIN: "pages.example.net",
            ARTIFACT_SERVER_DATABASE_URL: storage.databaseUrl,
            ARTIFACT_SERVER_S3_ACCESS_KEY_ID: "key",
            ARTIFACT_SERVER_S3_BUCKET: "bucket",
            ARTIFACT_SERVER_S3_ENDPOINT: "http://127.0.0.1:1",
            ARTIFACT_SERVER_S3_REGION: "us-east-1",
            ARTIFACT_SERVER_S3_SECRET_ACCESS_KEY: "secret",
            ARTIFACT_SERVER_WORKSPACES_ORIGIN: "https://example.com",
          }},
        );
        return stdout;
      } catch (cause) {
        return z.object({stderr: z.string()}).loose().parse(cause).stderr;
      }
    };
    expect(await grant(role)).toContain("The database has no role");
    await storage.execute(`CREATE ROLE ${quoted} BYPASSRLS`);
    expect(await grant(role)).toContain("does not limit the role");
    await storage.execute(`ALTER ROLE ${quoted} NOBYPASSRLS`);
    // Two deployments can run the command at the same time.
    expect((await Promise.all([grant(role), grant(role)])).map((text) => JSON.parse(text)))
      .toEqual([{granted: true, role}, {granted: true, role}]);
    expect(await storage.rows(
      `SELECT has_table_privilege('${role}', 'projects', 'UPDATE') AS used,
         has_table_privilege('${role}', 'artifact_server_postgres_migrations', 'UPDATE') AS migrations`,
    )).toEqual([{migrations: false, used: true}]);
    // A role without the grant cannot run the functions of the service.
    const other = `other_${randomUUID().replaceAll("-", "")}`;
    await storage.execute(`CREATE ROLE ${other}`);
    expect(await storage.rows(
      `SELECT has_function_privilege('${other}', oid, 'EXECUTE') AS allowed
       FROM pg_proc WHERE proname LIKE 'service\\_%' GROUP BY 1`,
    )).toEqual([{allowed: false}]);
    await storage.execute(`DROP OWNED BY ${quoted}`);
    await storage.execute(`DROP ROLE ${quoted}`);
    await storage.execute(`DROP ROLE ${other}`);
  });

  async function connect(url: string, maxConnections = 2): Promise<PostgresDatabase> {
    const database = await PostgresDatabase.open({
      maxConnections,
      url: Redacted.make(url),
    }, "validate");
    closers.push(() => database.close());
    return database;
  }

  async function closeAll(): Promise<void> {
    await Promise.all(closers.splice(0).map((close) => close()));
  }
});

function insertProject(installationId: string): string {
  return `INSERT INTO projects (installation_id, id, name, created_at)
    VALUES ('${installationId}', 'prj_${randomUUID()}', 'Foreign', '2026-01-01T00:00:00.000Z')`;
}

/** Return the code of Postgres for a statement that must fail. */
async function refusal(work: Promise<unknown>): Promise<string> {
  try {
    await work;
  } catch (cause) {
    return z.object({reason: z.object({cause: z.object({code: z.string()}).loose()}).loose()})
      .loose().parse(cause).reason.cause.code;
  }
  return "no failure";
}

function query(database: PostgresDatabase, statement: string) {
  return database.run(Effect.gen(function*() {
    const sql = yield* SqlClient;
    return yield* sql.unsafe<object>(statement);
  }));
}
