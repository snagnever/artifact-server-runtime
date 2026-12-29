import {membershipRoles, type MembershipRole} from "../core/identity.js";
import {memberStatuses, type InstallationMember} from "../core/installation-identity.js";
import {IdentityConflict} from "../core/errors.js";

const {administrator, member, owner} = membershipRoles;
const {active} = memberStatuses;

const memberColumns =
  "id, installation_id, email, display_name, role, status, created_at, updated_at";

/** The members table of SQLite and D1, in which a role can be owner. */
function membersTableSql(name: string): string {
  return `CREATE TABLE ${name} (
    id TEXT PRIMARY KEY,
    installation_id TEXT NOT NULL,
    email TEXT NOT NULL,
    display_name TEXT NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('owner', 'administrator', 'member')),
    status TEXT NOT NULL CHECK (status IN ('active', 'inactive')),
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    UNIQUE (installation_id, email)
  )`;
}

/**
 * Give the role owner to the oldest active administrator of each installation
 * that has no active owner. Every database uses it, once, in its migration.
 */
export const nameFirstOwnerStatement = `
  UPDATE installation_members SET role = '${owner}'
  WHERE role = '${administrator}' AND status = '${active}' AND NOT EXISTS (
    SELECT 1 FROM installation_members AS earlier
    WHERE earlier.installation_id = installation_members.installation_id
      AND earlier.status = '${active}'
      AND (earlier.role = '${owner}' OR (
        earlier.role = '${administrator}' AND (
          earlier.created_at < installation_members.created_at OR (
            earlier.created_at = installation_members.created_at
            AND earlier.id < installation_members.id
          )
        )
      ))
  )`;

/**
 * Let a role be owner in SQLite and D1, which cannot change a CHECK in place.
 * Run every statement in one transaction. The logins and the sessions refer to
 * the members, so the rows go into the new table after it has its final name.
 */
export const acceptOwnerRoleStatements = [
  "PRAGMA defer_foreign_keys = ON",
  `CREATE TABLE installation_members_snapshot AS
    SELECT ${memberColumns} FROM installation_members`,
  membersTableSql("installation_members_next"),
  "DROP TABLE installation_members",
  "ALTER TABLE installation_members_next RENAME TO installation_members",
  `INSERT INTO installation_members (${memberColumns})
    SELECT ${memberColumns} FROM installation_members_snapshot`,
  "DROP TABLE installation_members_snapshot",
  nameFirstOwnerStatement,
] as const;

/** Let a role be owner in Postgres. */
export const postgresAcceptOwnerRoleStatements = [
  "ALTER TABLE installation_members DROP CONSTRAINT installation_members_role_check",
  `ALTER TABLE installation_members ADD CONSTRAINT installation_members_role_check
    CHECK (role IN ('owner', 'administrator', 'member'))`,
  nameFirstOwnerStatement,
] as const;

/** Add the principal that created a project. Every database uses it. */
export const projectCreatorStatement =
  "ALTER TABLE projects ADD COLUMN creator_principal_id TEXT";

/** Report whether the stored definition of the members table accepts an owner. */
export function acceptsOwnerRole(tableSql: string): boolean {
  return tableSql.includes(`'${owner}'`);
}

/** What a caller wants a member to become. */
export interface MemberChange {
  /** Whether the caller can give and take the role owner. */
  readonly mayChangeOwners: boolean;
  /** The role after the change, or null when the member stops being active. */
  readonly role: MembershipRole | null;
}

/**
 * The condition of an UPDATE of `installation_members` that takes a role or a
 * status. It keeps one active owner, or one active administrator while the
 * installation has no owner. The database evaluates it with the write, so two
 * changes at the same time cannot both remove the last one.
 */
export function memberChangeCondition(change: MemberChange): string {
  const keepsRole = change.role === null
    ? "FALSE"
    : `(role = '${change.role}' OR '${change.role}' = '${owner}')`;
  const authority = change.mayChangeOwners
    ? "TRUE"
    : change.role === owner
    ? "FALSE"
    : `role <> '${owner}'`;
  return `${authority} AND (
    status <> '${active}' OR role = '${member}' OR ${keepsRole} OR EXISTS (
      SELECT 1 FROM installation_members AS other
      WHERE other.installation_id = installation_members.installation_id
        AND other.id <> installation_members.id
        AND other.status = '${active}'
        AND (other.role = '${owner}' OR (
          installation_members.role = '${administrator}'
          AND other.role = '${administrator}'
        ))
    )
  )`;
}

/** Name the reason that {@link memberChangeCondition} refused a change. */
export function refusedMemberChange(
  existing: InstallationMember,
  change: MemberChange,
): IdentityConflict {
  if (!change.mayChangeOwners && (existing.role === owner || change.role === owner)) {
    return new IdentityConflict({
      message: "Only an owner can change the role or the access of an owner.",
    });
  }
  return new IdentityConflict({
    message: existing.role === owner
      ? "The installation must retain one active owner."
      : "The installation must retain one active administrator.",
  });
}
