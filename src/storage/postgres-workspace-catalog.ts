import {createHash, randomUUID} from "node:crypto";

import {Effect, Schema} from "effect";
import {SqlClient} from "effect/unstable/sql/SqlClient";
import {isSqlError} from "effect/unstable/sql/SqlError";
import {z} from "zod";

import {isPreviewLeaseToken} from "../application/content-access.js";
import {
  type Workspace,
  workspaceNameProblem,
  workspaceStatuses,
  type WorkspaceStatus,
} from "../core/workspace.js";
import type {PostgresDatabase} from "./postgres-database.js";

const workspaceRowSchema = z.object({
  createdAt: z.string(),
  installationId: z.string(),
  name: z.string(),
  ownerEmail: z.string(),
  status: z.enum([workspaceStatuses.active, workspaceStatuses.removed]),
});

const workspaceColumns = `workspace.installation_id AS "installationId",
  workspace.name, workspace.owner_email AS "ownerEmail", workspace.status,
  workspace.created_at AS "createdAt"`;

/** The catalog refused a change of a workspace. */
export class WorkspaceCatalogError extends Schema.TaggedError<WorkspaceCatalogError>()(
  "WorkspaceCatalogError",
  {
    message: Schema.String,
    reason: Schema.Literals(["invalid", "not_found", "reserved", "used"]),
  },
) {}

/**
 * The trusted list of the workspaces that one service serves. It is above the
 * installations, so it is the only place that reads more than one of them.
 */
export class PostgresWorkspaceCatalog {
  readonly #database: PostgresDatabase;

  constructor(database: PostgresDatabase) {
    this.#database = database;
  }

  /** Create one workspace and its empty installation. */
  async create(command: {
    readonly name: string;
    readonly now: Date;
    readonly ownerEmail: string;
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
    const createdAt = command.now.toISOString();
    const workspace: Workspace = {
      createdAt,
      installationId: `wsp_${randomUUID()}`,
      name: command.name,
      ownerEmail: command.ownerEmail.trim().toLowerCase(),
      status: workspaceStatuses.active,
    };
    try {
      await this.#database.run(Effect.gen(function*() {
        const sql = yield* SqlClient;
        yield* sql.withTransaction(Effect.gen(function*() {
          yield* sql`INSERT INTO artifact_installations (id, created_at)
            VALUES (${workspace.installationId}, ${createdAt})`;
          yield* sql`INSERT INTO workspaces (
            installation_id, name, owner_email, status, created_at, updated_at
          ) VALUES (
            ${workspace.installationId}, ${workspace.name}, ${workspace.ownerEmail},
            ${workspace.status}, ${createdAt}, ${createdAt}
          )`;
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
    return workspace;
  }

  /** Read each workspace in the order of its name. */
  list(): Promise<readonly Workspace[]> {
    return this.#select("ORDER BY workspace.name", []);
  }

  /** Read the active workspaces that have an expired upload to remove. */
  listWithExpiredUploads(now: Date): Promise<readonly Workspace[]> {
    return this.#select(
      `WHERE workspace.status = $1 AND EXISTS (
         SELECT 1 FROM staged_uploads AS upload
         WHERE upload.installation_id = workspace.installation_id
           AND upload.status = 'open' AND upload.expires_at <= $2
       ) ORDER BY workspace.name`,
      [workspaceStatuses.active, now.toISOString()],
    );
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
        `JOIN content_sessions AS lease
          ON lease.installation_id = workspace.installation_id
        WHERE lease.token_digest = $1 AND workspace.status = $2`,
        [createHash("sha256").update(token).digest("hex"), workspaceStatuses.active],
      )
      : await this.#select(
        `JOIN versions AS version
          ON version.installation_id = workspace.installation_id
        WHERE version.content_token = $1 AND workspace.status = $2`,
        [token, workspaceStatuses.active],
      );
    // Tokens are random. Two owners of one token is a defect, so serve neither.
    return found.length === 1 ? found[0] ?? null : null;
  }

  /** Close or open the address of a workspace. This deletes no data. */
  async changeStatus(
    name: string,
    status: WorkspaceStatus,
    now: Date,
  ): Promise<Workspace> {
    const changed = await this.#database.run(Effect.gen(function*() {
      const sql = yield* SqlClient;
      return yield* sql.unsafe<object>(
        `UPDATE workspaces AS workspace SET status = $1, updated_at = $2
         WHERE workspace.name = $3 RETURNING ${workspaceColumns}`,
        [status, now.toISOString(), name],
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
