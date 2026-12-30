import {createHash, randomUUID} from "node:crypto";

import {Effect, Schema} from "effect";
import {SqlClient} from "effect/unstable/sql/SqlClient";
import {isSqlError} from "effect/unstable/sql/SqlError";
import {z} from "zod";

import {isPreviewLeaseToken} from "../application/content-access.js";
import {
  type Account,
  accountIdentityProviderName,
  maximumCreatedWorkspaces,
} from "../core/account.js";
import {membershipRoles} from "../core/identity.js";
import {memberStatuses} from "../core/installation-identity.js";
import {defaultProjectId} from "../core/model.js";
import {
  type Workspace,
  workspaceNameProblem,
  workspaceStatuses,
  type WorkspaceStatus,
  workspaceTitle,
} from "../core/workspace.js";
import type {PostgresDatabase} from "./postgres-database.js";
import {enterInstallation, serviceFunctions} from "./postgres-row-security.js";

const workspaceRowSchema = z.object({
  createdAt: z.string(),
  installationId: z.string(),
  name: z.string(),
  ownerEmail: z.string(),
  status: z.enum([
    workspaceStatuses.active,
    workspaceStatuses.deleting,
    workspaceStatuses.removed,
  ]),
  title: z.string(),
});

const workspaceColumns = `workspace.installation_id AS "installationId",
  workspace.name, workspace.owner_email AS "ownerEmail", workspace.status,
  workspace.title, workspace.created_at AS "createdAt"`;

/** The catalog refused a change of a workspace. */
export class WorkspaceCatalogError extends Schema.TaggedError<WorkspaceCatalogError>()(
  "WorkspaceCatalogError",
  {
    message: Schema.String,
    reason: Schema.Literals([
      "invalid",
      "limit",
      "not_found",
      "reserved",
      "title",
      "used",
    ]),
  },
) {}

/** The name of the project that each new workspace has. */
const firstProjectName = "General";

/** The account that creates a workspace and becomes its first owner. */
export interface WorkspaceFounder {
  readonly account: Account;
  readonly memberId: string;
}

/**
 * The trusted list of the workspaces that one service serves. It is above the
 * installations, so it is the only place that reads more than one of them.
 */
export class PostgresWorkspaceCatalog {
  readonly #database: PostgresDatabase;

  constructor(database: PostgresDatabase) {
    this.#database = database;
  }

  /**
   * Create one workspace, its installation, and its first project. With a
   * founder, the same transaction also creates the owner, so a failure leaves
   * no workspace without an owner. A founder who repeats the command gets the
   * workspace of the first time.
   */
  async create(command: {
    readonly founder?: WorkspaceFounder;
    readonly name: string;
    readonly now: Date;
    readonly ownerEmail: string;
    readonly title?: string;
  }): Promise<Workspace> {
    const problem = workspaceNameProblem(command.name);
    if (problem !== null) {
      throw new WorkspaceCatalogError({
        message: problem === "reserved"
          ? `The service keeps the name ${command.name}.`
          : "A workspace name has 3 to 40 lowercase letters, digits, and hyphens, and starts and ends with a letter or a digit.",
        reason: problem,
      });
    }
    const title = workspaceTitle(command.title ?? command.name);
    if (title === null) {
      throw new WorkspaceCatalogError({
        message: "A workspace title has 1 to 60 characters.",
        reason: "title",
      });
    }
    const createdAt = command.now.toISOString();
    const founder = command.founder ?? null;
    const workspace: Workspace = {
      createdAt,
      installationId: `wsp_${randomUUID()}`,
      name: command.name,
      ownerEmail: command.ownerEmail.trim().toLowerCase(),
      status: workspaceStatuses.active,
      title,
    };
    try {
      return await this.#database.run(Effect.gen(function*() {
        const sql = yield* SqlClient;
        return yield* sql.withTransaction(Effect.gen(function*() {
          if (founder !== null) {
            const repeated = yield* repeatedCreation(founder.account.id, workspace.name);
            if (repeated !== null) return repeated;
          }
          yield* enterInstallation(workspace.installationId);
          yield* sql`INSERT INTO artifact_installations (id, created_at)
            VALUES (${workspace.installationId}, ${createdAt})`;
          yield* sql`INSERT INTO workspaces (
            installation_id, name, title, owner_email, status,
            creator_account_id, created_at, updated_at
          ) VALUES (
            ${workspace.installationId}, ${workspace.name}, ${title},
            ${workspace.ownerEmail}, ${workspace.status},
            ${founder === null ? null : founder.account.id}, ${createdAt}, ${createdAt}
          )`;
          yield* sql`INSERT INTO projects (installation_id, id, name, created_at)
            VALUES (${workspace.installationId}, ${defaultProjectId},
              ${firstProjectName}, ${createdAt})`;
          if (founder !== null) yield* insertOwner(workspace, founder);
          return workspace;
        }));
      }));
    } catch (cause) {
      if (isSqlError(cause) && cause.reason._tag === "UniqueViolation") {
        throw new WorkspaceCatalogError({
          message: `The name ${command.name} is already used.`,
          reason: "used",
        });
      }
      throw cause;
    }
  }

  /** Read each workspace in the order of its name. */
  list(): Promise<readonly Workspace[]> {
    return this.#select("ORDER BY workspace.name", []);
  }

  /**
   * Read the active workspaces with an expired upload, a deleted artifact, or a
   * stored file to remove. Null keeps the deleted artifacts.
   */
  listWithCleanup(before: {
    readonly artifacts: string | null;
    readonly uploads: string;
  }): Promise<readonly Workspace[]> {
    return this.#select(
      `JOIN ${serviceFunctions.removableWorkspaces}($2, $3) AS waiting
         ON waiting.installation_id = workspace.installation_id
       WHERE workspace.status = $1 ORDER BY workspace.name`,
      [workspaceStatuses.active, before.uploads, before.artifacts ?? ""],
    );
  }

  /**
   * Read the workspaces to delete: each one that somebody removed at this time
   * or before it, and each one with a deletion that did not end.
   */
  listToDelete(removedBefore: string | null): Promise<readonly Workspace[]> {
    return this.#select(
      `WHERE workspace.status = $1 OR (workspace.status = $2 AND workspace.updated_at <= $3)
       ORDER BY workspace.name`,
      [workspaceStatuses.deleting, workspaceStatuses.removed, removedBefore ?? ""],
    );
  }

  /**
   * Start the deletion of a workspace that somebody removed at this time or
   * before it. After this, nobody can restore it. The answer is false for each
   * other workspace.
   */
  async startDeletion(installationId: string, removedBefore: string): Promise<boolean> {
    const started = await this.#database.run(Effect.gen(function*() {
      const sql = yield* SqlClient;
      return yield* sql`UPDATE workspaces SET status = ${workspaceStatuses.deleting}
        WHERE installation_id = ${installationId} AND (
          status = ${workspaceStatuses.deleting}
          OR (status = ${workspaceStatuses.removed} AND updated_at <= ${removedBefore})
        ) RETURNING installation_id`;
    }));
    return started.length === 1;
  }

  /** Read one active workspace by the name in its host. */
  async findByName(name: string): Promise<Workspace | null> {
    const found = await this.#select(
      "WHERE workspace.name = $1 AND workspace.status = $2",
      [name, workspaceStatuses.active],
    );
    return found[0] ?? null;
  }

  /**
   * Read the active workspace that published the page of a content host. A
   * version keeps its token, and a review lease keeps only its digest.
   */
  async findByContentToken(token: string): Promise<Workspace | null> {
    const found = isPreviewLeaseToken(token)
      ? await this.#select(
        `JOIN ${serviceFunctions.leaseWorkspaces}($1) AS lease
          ON lease.installation_id = workspace.installation_id
        WHERE workspace.status = $2`,
        [createHash("sha256").update(token).digest("hex"), workspaceStatuses.active],
      )
      : await this.#select(
        `JOIN ${serviceFunctions.versionTokenWorkspaces}($1) AS version
          ON version.installation_id = workspace.installation_id
        WHERE workspace.status = $2`,
        [token, workspaceStatuses.active],
      );
    // Tokens are random. Two owners of one token is a defect, so serve neither.
    return found.length === 1 ? found[0] ?? null : null;
  }

  /**
   * Close or open the address of a workspace. The deletion of a removed one
   * waits from the first removal.
   */
  async changeStatus(
    name: string,
    status: Exclude<WorkspaceStatus, typeof workspaceStatuses.deleting>,
    now: Date,
  ): Promise<Workspace> {
    const changed = await this.#database.run(Effect.gen(function*() {
      const sql = yield* SqlClient;
      return yield* sql.unsafe<object>(
        `UPDATE workspaces AS workspace SET status = $1,
           updated_at = CASE WHEN workspace.status = $1 THEN workspace.updated_at ELSE $2 END
         WHERE workspace.name = $3 AND workspace.status <> $4
         RETURNING ${workspaceColumns}`,
        [status, now.toISOString(), name, workspaceStatuses.deleting],
      );
    }));
    const [workspace] = z.array(workspaceRowSchema).parse(changed);
    if (workspace === undefined) {
      throw new WorkspaceCatalogError({
        message: `No workspace has the name ${name}.`,
        reason: "not_found",
      });
    }
    return workspace;
  }

  #select(
    clause: string,
    parameters: readonly string[],
  ): Promise<readonly Workspace[]> {
    return this.#database.run(Effect.gen(function*() {
      const sql = yield* SqlClient;
      const rows = yield* sql.unsafe<object>(
        `SELECT ${workspaceColumns} FROM workspaces AS workspace ${clause}`,
        parameters,
      );
      return z.array(workspaceRowSchema).parse(rows);
    }));
  }
}

/**
 * Find the workspace of a repeated command, and refuse one account that created
 * too many. The lock on the account puts two commands of one person in order.
 */
const repeatedCreation = Effect.fn("PostgresWorkspaceCatalog.repeatedCreation")(
  function*(accountId: string, name: string) {
    const sql = yield* SqlClient;
    yield* sql`SELECT id FROM accounts WHERE id = ${accountId} FOR UPDATE`;
    const rows = yield* sql.unsafe<object>(
      `SELECT ${workspaceColumns} FROM workspaces AS workspace WHERE workspace.creator_account_id = $1`,
      [accountId],
    );
    const created = z.array(workspaceRowSchema).parse(rows);
    const repeated = created.find((workspace) =>
      workspace.name === name && workspace.status === workspaceStatuses.active);
    if (repeated !== undefined) return repeated;
    if (created.length >= maximumCreatedWorkspaces) {
      return yield* new WorkspaceCatalogError({
        message: `One account creates a maximum of ${maximumCreatedWorkspaces} workspaces.`,
        reason: "limit",
      });
    }
    return null;
  },
);

/** Make the founder the owner, with the login of the account. */
const insertOwner = Effect.fn("PostgresWorkspaceCatalog.insertOwner")(
  function*(workspace: Workspace, {account, memberId}: WorkspaceFounder) {
    const sql = yield* SqlClient;
    yield* sql`INSERT INTO installation_members (
      installation_id, id, email, display_name, role, status, created_at, updated_at
    ) VALUES (
      ${workspace.installationId}, ${memberId}, ${account.email},
      ${account.displayName}, ${membershipRoles.owner}, ${memberStatuses.active},
      ${workspace.createdAt}, ${workspace.createdAt}
    )`;
    yield* sql`INSERT INTO external_identities (
      installation_id, provider, subject, member_id, email, bound_at
    ) VALUES (
      ${workspace.installationId}, ${accountIdentityProviderName}, ${account.id},
      ${memberId}, ${account.email}, ${workspace.createdAt}
    )`;
  },
);
