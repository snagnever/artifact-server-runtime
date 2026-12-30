import * as PgClient from "@effect/sql-pg/PgClient";
import {Effect, Option, Schema, Semaphore} from "effect";
import * as Reactivity from "effect/unstable/reactivity/Reactivity";
import {make as makeSqlClient, SqlClient} from "effect/unstable/sql/SqlClient";
import {z} from "zod";

/** The setting of one transaction that names its installation. */
const installationSetting = "artifact_server.installation_id";

/** Its value, or NULL. After a transaction with a value, Postgres keeps ''. */
const currentInstallation =
  `(SELECT NULLIF(current_setting('${installationSetting}', true), ''))`;

/** These rows belong to the service, which finds a workspace with them. */
const serviceTables: ReadonlySet<string> = new Set([
  "workspace_entry_codes",
  "workspaces",
]);

/**
 * The statements that limit one table to the installation of the transaction.
 * Each migration that creates a table with an installation ID runs them. The
 * owner of the table is not limited, so a standalone installation that uses
 * one role works as before.
 */
export function installationPolicy(
  table: string,
  column = "installation_id",
): readonly string[] {
  const own = `${column} = ${currentInstallation}`;
  const rows = serviceTables.has(table)
    ? `${own} OR ${currentInstallation} IS NULL`
    : own;
  return [
    `ALTER TABLE ${table} ENABLE ROW LEVEL SECURITY`,
    `DROP POLICY IF EXISTS installation_rows ON ${table}`,
    `CREATE POLICY installation_rows ON ${table} USING (${rows}) WITH CHECK (${rows})`,
  ];
}

/**
 * The only reads of the service in the rows of more than one workspace. Each
 * function runs as the owner of the tables and gives only what its name says.
 */
export const serviceFunctions = {
  accountSessionWorkspaces: "service_account_session_workspaces",
  /** The current service reads `removableWorkspaces`. An older one still reads this. */
  expiredUploadWorkspaces: "service_expired_upload_workspaces",
  invitationWorkspaces: "service_invitation_workspaces",
  leaseWorkspaces: "service_lease_workspaces",
  memberships: "service_memberships",
  personWorkspaces: "service_person_workspaces",
  removableWorkspaces: "service_removable_workspaces",
  versionTokenWorkspaces: "service_version_token_workspaces",
} as const;

const functionBodies: readonly (readonly [signature: string, returns: string, body: string])[] = [
  [
    `${serviceFunctions.versionTokenWorkspaces}(token TEXT)`,
    "TABLE (installation_id TEXT)",
    `SELECT version.installation_id FROM public.versions AS version
     WHERE version.content_token = token`,
  ],
  [
    `${serviceFunctions.leaseWorkspaces}(digest TEXT)`,
    "TABLE (installation_id TEXT)",
    `SELECT lease.installation_id FROM public.content_sessions AS lease
     WHERE lease.token_digest = digest`,
  ],
  [
    `${serviceFunctions.expiredUploadWorkspaces}(before TEXT)`,
    "TABLE (installation_id TEXT)",
    `SELECT DISTINCT upload.installation_id FROM public.staged_uploads AS upload
     WHERE upload.status = 'open' AND upload.expires_at <= before`,
  ],
  [
    `${serviceFunctions.accountSessionWorkspaces}(digest TEXT)`,
    "TABLE (installation_id TEXT, token_digest TEXT)",
    `SELECT entered.installation_id, entered.token_digest
     FROM public.application_sessions AS entered
     WHERE entered.account_session_digest = digest`,
  ],
  [
    `${serviceFunctions.memberships}(address TEXT)`,
    "TABLE (installation_id TEXT, name TEXT, title TEXT, role TEXT)",
    `SELECT workspace.installation_id, workspace.name, workspace.title, member.role
     FROM public.installation_members AS member
     JOIN public.workspaces AS workspace
       ON workspace.installation_id = member.installation_id
     WHERE member.email = address AND member.status = 'active'
       AND workspace.status = 'active'
     UNION ALL
     SELECT workspace.installation_id, workspace.name, workspace.title, 'owner'
     FROM public.workspaces AS workspace
     WHERE workspace.owner_email = address AND workspace.status = 'active'
       AND NOT EXISTS (
         SELECT 1 FROM public.installation_members AS member
         WHERE member.installation_id = workspace.installation_id
       )`,
  ],
];

/** Migration 46 adds this function with its table. */
const invitationFunctionBodies: typeof functionBodies = [
  [
    `${serviceFunctions.invitationWorkspaces}(digest TEXT)`,
    "TABLE (installation_id TEXT)",
    `SELECT invitation.installation_id FROM public.workspace_invitations AS invitation
     WHERE invitation.secret_digest = digest`,
  ],
];

/** Migration 48 adds these functions. */
const deletionFunctionBodies: typeof functionBodies = [
  [
    `${serviceFunctions.removableWorkspaces}(uploads_before TEXT, artifacts_before TEXT)`,
    "TABLE (installation_id TEXT)",
    `SELECT upload.installation_id FROM public.staged_uploads AS upload
     WHERE upload.expires_at <= uploads_before
     UNION
     SELECT artifact.installation_id FROM public.artifacts AS artifact
     WHERE artifact.deleted_at <= artifacts_before
     UNION
     SELECT removal.installation_id FROM public.blob_removals AS removal`,
  ],
  [
    `${serviceFunctions.personWorkspaces}(address TEXT)`,
    "TABLE (installation_id TEXT)",
    `SELECT member.installation_id FROM public.installation_members AS member
     WHERE member.email = address
     UNION
     SELECT identity.installation_id FROM public.external_identities AS identity
     WHERE identity.email = address
     UNION
     SELECT invitation.installation_id FROM public.workspace_invitations AS invitation
     WHERE invitation.email = address
     UNION
     SELECT report.installation_id FROM public.public_link_reports AS report
     WHERE report.reporter_email = address`,
  ],
];

const createFunctions = (bodies: typeof functionBodies) => bodies.flatMap(
  ([signature, returns, body]) => [
    `CREATE OR REPLACE FUNCTION public.${signature} RETURNS ${returns}
     LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
     AS $body$ ${body} $body$`,
    `REVOKE ALL ON FUNCTION public.${signature} FROM PUBLIC`,
  ],
);

/** Create the functions. Only the owner and a granted role can run them. */
export const serviceFunctionStatements = createFunctions(functionBodies);
export const invitationFunctionStatements = createFunctions(invitationFunctionBodies);
export const deletionFunctionStatements = createFunctions(deletionFunctionBodies);

/** A role cannot be the role of the workspace service. */
export class ServiceRoleError extends Schema.TaggedError<ServiceRoleError>()(
  "ServiceRoleError",
  {message: Schema.String},
) {}

/**
 * Let one role use the rows of the workspaces, but not change the schema. The
 * owner of the tables runs this after each migration.
 */
export const grantServiceRole = Effect.fn("PostgresRowSecurity.grantServiceRole")(
  function*(role: string) {
    const sql = yield* SqlClient;
    yield* sql.withTransaction(Effect.gen(function*() {
      // Two grants at the same time fail with "tuple concurrently updated".
      yield* sql`SELECT pg_advisory_xact_lock(hashtext(${installationSetting}))`;
      const found = z.array(z.object({unlimited: z.boolean()})).parse(
        yield* sql`SELECT role.rolsuper OR role.rolbypassrls
            OR pg_has_role(role.oid, artifacts.relowner, 'MEMBER') AS unlimited
          FROM pg_roles AS role, pg_class AS artifacts
          WHERE role.rolname = ${role}
            AND artifacts.oid = to_regclass('public.artifacts')`,
      );
      if (found.length === 0) {
        yield* new ServiceRoleError({
          message: `The database has no role ${role}. Create it first with CREATE ROLE.`,
        });
      }
      if (found.some(({unlimited}) => unlimited)) {
        yield* new ServiceRoleError({
          message: `Postgres does not limit the role ${role} to one workspace. ` +
            "Use a role that does not own the tables, is not a superuser, and has no BYPASSRLS.",
        });
      }
      const name = `"${role.replaceAll("\"", "\"\"")}"`;
      for (const statement of [
        `GRANT USAGE ON SCHEMA public TO ${name}`,
        `GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO ${name}`,
        `REVOKE INSERT, UPDATE, DELETE ON artifact_server_postgres_migrations FROM ${name}`,
        `GRANT USAGE ON ALL SEQUENCES IN SCHEMA public TO ${name}`,
        ...[
          ...functionBodies,
          ...invitationFunctionBodies,
          ...deletionFunctionBodies,
        ].map(([signature]) => `GRANT EXECUTE ON FUNCTION public.${signature} TO ${name}`),
      ]) {
        yield* sql.unsafe(statement);
      }
    }));
  },
);

/** Limit the current transaction to one installation. */
export const enterInstallation = Effect.fn("PostgresRowSecurity.enterInstallation")(
  function*(installationId: string) {
    const sql = yield* SqlClient;
    yield* sql`SELECT set_config(${installationSetting}, ${installationId}, true)`;
  },
);

/**
 * Make a client that runs each statement in a transaction of one installation.
 * The value ends with the transaction, so the next user of the connection does
 * not get it. A statement outside a transaction gets its own one. More
 * transactions than `connections` wait, so one installation cannot use all
 * connections of the pool.
 */
export const makeInstallationClient = Effect.fn("PostgresRowSecurity.makeInstallationClient")(
  function*(installationId: string, connections: number) {
    const pool = yield* SqlClient;
    const turns = yield* Semaphore.make(connections);
    const enter = enterInstallation(installationId).pipe(
      Effect.provideService(SqlClient, pool),
    );
    const withTransaction: SqlClient["withTransaction"] = (effect) =>
      Effect.flatMap(
        Effect.serviceOption(pool.transactionService),
        (current) => Option.isSome(current)
          ? pool.withTransaction(effect)
          : turns.withPermit(pool.withTransaction(Effect.andThen(enter, effect))),
      );
    const client = yield* makeSqlClient({
      // Only a stream uses this connection, and a stream has no transaction here.
      acquirer: Effect.die(
        new Error("A stream does not work in the limits of one installation."),
      ),
      borrower: (use) => withTransaction(
        Effect.flatMap(Effect.serviceOption(pool.transactionService), (current) =>
          use(Option.getOrThrow(current)[0])),
      ),
      compiler: PgClient.makeCompiler(),
      spanAttributes: [["db.system.name", "postgresql"]],
      transactionService: pool.transactionService,
    }).pipe(Effect.provide(Reactivity.layer));
    return Object.assign(client, {withTransaction});
  },
);

const reportSchema = z.array(z.object({
  privileges: z.boolean(),
  protected: z.boolean(),
  table: z.string(),
}));

/** Tell if Postgres applies the policies to the role of this connection. */
export const readRowSecurityActive = Effect.gen(function*() {
  const sql = yield* SqlClient;
  const rows = yield* sql.unsafe<object>(
    `SELECT COALESCE(row_security_active(to_regclass('public.artifacts')), false) AS active`,
  );
  return z.tuple([z.object({active: z.boolean()})]).parse(rows)[0].active;
});

/**
 * Name each table with an installation ID that does not limit the role of this
 * connection, or that this role cannot use. An owner, a superuser, and a role
 * with BYPASSRLS have no limit.
 */
export const readRowSecurityProblems = Effect.gen(function*() {
  const sql = yield* SqlClient;
  const rows = yield* sql.unsafe<object>(
    `SELECT relation.relname AS "table",
       row_security_active(relation.oid) AND EXISTS (
         SELECT 1 FROM pg_policy AS policy WHERE policy.polrelid = relation.oid
       ) AS "protected",
       has_table_privilege(relation.oid, 'SELECT')
         AND has_table_privilege(relation.oid, 'INSERT')
         AND has_table_privilege(relation.oid, 'UPDATE')
         AND has_table_privilege(relation.oid, 'DELETE') AS "privileges"
     FROM pg_class AS relation
     WHERE relation.relnamespace = 'public'::regnamespace
       AND relation.relkind IN ('r', 'p')
       AND (relation.relname = 'artifact_installations' OR EXISTS (
         SELECT 1 FROM pg_attribute AS attribute
         WHERE attribute.attrelid = relation.oid
           AND attribute.attname = 'installation_id'
           AND NOT attribute.attisdropped
       ))
     ORDER BY relation.relname`,
  );
  const tables = reportSchema.parse(rows);
  const names = (kind: "privileges" | "protected") =>
    tables.filter((table) => !table[kind]).map(({table}) => table);
  return {unprotected: names("protected"), unusable: names("privileges")};
});
