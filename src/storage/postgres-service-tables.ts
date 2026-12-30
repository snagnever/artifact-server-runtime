import {Effect} from "effect";
import {SqlClient} from "effect/unstable/sql/SqlClient";
import {z} from "zod";

/** The tables that the migrations 41 to 47 created for the hosted service. */
const serviceTables = [
  "account_login_attempts",
  "account_logins",
  "account_sessions",
  "accounts",
  "public_link_reports",
  "workspace_entry_codes",
  "workspace_invitations",
  "workspaces",
] as const;

/** The functions that these migrations created. */
const serviceFunctions = [
  "service_account_session_workspaces",
  "service_expired_upload_workspaces",
  "service_invitation_workspaces",
  "service_lease_workspaces",
  "service_memberships",
  "service_person_workspaces",
  "service_removable_workspaces",
  "service_version_token_workspaces",
] as const;

const namesSchema = z.array(z.object({name: z.string()}));
const usedSchema = z.tuple([z.object({used: z.boolean()})]);

/**
 * Remove the tables of the hosted service from a database that an earlier
 * version made. One installation never wrote a row in them. When one of them
 * has a row, the database belongs to the hosted service, and nothing changes.
 */
export const removeEmptyServiceTables = Effect.gen(function*() {
  const sql = yield* SqlClient;
  const present = namesSchema.parse(yield* sql`
    SELECT relname AS name FROM pg_class
    WHERE relnamespace = 'public'::regnamespace AND relkind = 'r'
      AND ${sql.in("relname", serviceTables)}
    ORDER BY relname`).map(({name}) => name);
  if (present.length === 0) return;
  // No other process can add a row between the check and the removal.
  yield* sql.unsafe(`LOCK TABLE ${present.join(", ")} IN ACCESS EXCLUSIVE MODE`);
  const [{used}] = usedSchema.parse(yield* sql.unsafe<object>(`SELECT ${
    present.map((name) => `EXISTS (SELECT 1 FROM ${name})`).join(" OR ")
  } AS used`));
  if (used) return;
  const limited = namesSchema.parse(yield* sql`
    SELECT relation.relname AS name
    FROM pg_policy AS policy
    JOIN pg_class AS relation ON relation.oid = policy.polrelid
    WHERE policy.polname = 'installation_rows'
      AND relation.relnamespace = 'public'::regnamespace
      AND NOT ${sql.in("relation.relname", serviceTables)}
    ORDER BY relation.relname`).map(({name}) => name);
  for (const statement of [
    // Postgres does not change a table that still waits for a deferred check.
    "SET CONSTRAINTS ALL IMMEDIATE",
    ...serviceFunctions.map((name) => `DROP FUNCTION IF EXISTS public.${name}`),
    "ALTER TABLE application_sessions DROP CONSTRAINT IF EXISTS application_sessions_account_session_digest_fkey",
    `DROP TABLE ${present.join(", ")}`,
    "DROP INDEX IF EXISTS application_sessions_account, versions_content_token, content_sessions_token_digest, installation_members_email",
    ...limited.flatMap((name) => [
      `DROP POLICY installation_rows ON ${name}`,
      `ALTER TABLE ${name} DISABLE ROW LEVEL SECURITY`,
    ]),
  ]) {
    yield* sql.unsafe(statement);
  }
});
