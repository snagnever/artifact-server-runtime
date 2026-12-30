import {Effect} from "effect";
import {SqlClient} from "effect/unstable/sql/SqlClient";
import {z} from "zod";

import type {Account} from "../core/account.js";
import {type AssignedRole, membershipRoles} from "../core/identity.js";
import {memberStatuses} from "../core/installation-identity.js";
import {
  maximumWaitingInvitations,
  type WorkspaceInvitation,
} from "../core/workspace-invitation.js";
import {workspaceStatuses} from "../core/workspace.js";
import type {PostgresDatabase} from "./postgres-database.js";
import {enterInstallation, serviceFunctions} from "./postgres-row-security.js";

const invitationRowSchema = z.object({
  createdAt: z.string(),
  email: z.string(),
  expiresAt: z.string(),
  id: z.string(),
  invitedBy: z.string(),
  role: z.enum([membershipRoles.administrator, membershipRoles.member]),
});
const offerRowSchema = invitationRowSchema.extend({
  workspaceName: z.string(),
  workspaceTitle: z.string(),
});

/**
 * The invitations that a person can still accept. An invitation ends with the
 * access or the rights of the person who sent it.
 */
const invitationColumns = `invitation.id, invitation.email, invitation.role,
  invitation.created_at AS "createdAt", invitation.expires_at AS "expiresAt",
  inviter.display_name AS "invitedBy"`;
const validInvitations = `workspace_invitations AS invitation
  JOIN installation_members AS inviter
    ON inviter.installation_id = invitation.installation_id
   AND inviter.id = invitation.invited_by
   AND inviter.status = '${memberStatuses.active}'
   AND inviter.role IN ('${membershipRoles.administrator}', '${membershipRoles.owner}')`;

/** What an invitation offers to the person who opened its address. */
export interface InvitationOffer extends WorkspaceInvitation {
  readonly workspaceName: string;
  readonly workspaceTitle: string;
}

/** Why the workspace has no new invitation. */
export type InvitationRefusal = "limit" | "member" | "not_allowed";

/** The invitations of the workspaces, each with only a digest of its secret. */
export class PostgresInvitationRepository {
  readonly #database: PostgresDatabase;

  constructor(database: PostgresDatabase) {
    this.#database = database;
  }

  /** Keep one invitation. It replaces the last one of the same address. */
  create(command: {
    readonly email: string;
    readonly expiresAt: Date;
    readonly id: string;
    readonly installationId: string;
    readonly inviterId: string;
    readonly now: Date;
    readonly role: AssignedRole;
    readonly secretDigest: string;
  }): Promise<InvitationRefusal | WorkspaceInvitation> {
    const {email, id, installationId, inviterId} = command;
    const now = command.now.toISOString();
    return this.#inInstallation(installationId, Effect.gen(function*() {
      const sql = yield* SqlClient;
      const members = yield* sql`SELECT id FROM installation_members
        WHERE installation_id = ${installationId} AND email = ${email}`;
      if (members.length > 0) return "member";
      yield* sql`DELETE FROM workspace_invitations
        WHERE installation_id = ${installationId} AND expires_at <= ${now}`;
      const waiting = yield* sql`SELECT id FROM workspace_invitations
        WHERE installation_id = ${installationId} AND email <> ${email}`;
      if (waiting.length >= maximumWaitingInvitations) return "limit";
      yield* sql`INSERT INTO workspace_invitations (
          installation_id, id, email, role, secret_digest, invited_by, created_at, expires_at
        ) VALUES (
          ${installationId}, ${id}, ${email}, ${command.role}, ${command.secretDigest},
          ${inviterId}, ${now}, ${command.expiresAt.toISOString()}
        ) ON CONFLICT (installation_id, email) DO UPDATE SET
          id = EXCLUDED.id, role = EXCLUDED.role, secret_digest = EXCLUDED.secret_digest,
          invited_by = EXCLUDED.invited_by, created_at = EXCLUDED.created_at,
          expires_at = EXCLUDED.expires_at`;
      // The rights of the inviter can come from an old answer of a cache.
      const created = yield* sql.unsafe<object>(
        `SELECT ${invitationColumns} FROM ${validInvitations}
         WHERE invitation.installation_id = $1 AND invitation.id = $2`,
        [installationId, id],
      );
      return z.array(invitationRowSchema).parse(created)[0] ?? "not_allowed";
    }));
  }

  /** Read the invitations that wait for an answer, the newest one first. */
  list(installationId: string, now: Date): Promise<readonly WorkspaceInvitation[]> {
    return this.#inInstallation(installationId, Effect.gen(function*() {
      const sql = yield* SqlClient;
      const rows = yield* sql.unsafe<object>(
        `SELECT ${invitationColumns} FROM ${validInvitations}
         WHERE invitation.installation_id = $1 AND invitation.expires_at > $2
         ORDER BY invitation.created_at DESC, invitation.id`,
        [installationId, now.toISOString()],
      );
      return z.array(invitationRowSchema).parse(rows);
    }));
  }

  /** Remove one invitation. The answer is false when it does not exist. */
  cancel(installationId: string, id: string): Promise<boolean> {
    return this.#inInstallation(installationId, Effect.gen(function*() {
      const sql = yield* SqlClient;
      const removed = yield* sql`DELETE FROM workspace_invitations
        WHERE installation_id = ${installationId} AND id = ${id} RETURNING id`;
      return removed.length > 0;
    }));
  }

  /** Read what the invitation of this secret offers, also to another address. */
  find(secretDigest: string, now: Date): Promise<InvitationOffer | null> {
    return this.#database.run(Effect.gen(function*() {
      const sql = yield* SqlClient;
      return yield* sql.withTransaction(Effect.map(
        enterOffer(secretDigest, now),
        (entered) => entered === null ? null : entered.offer,
      ));
    }));
  }

  /**
   * Make the account a member, and remove the invitation. An active member
   * keeps the role, and a deactivated member stays outside. The answer is null
   * when the invitation gives nothing to this account.
   */
  accept(command: {
    readonly account: Account;
    readonly memberId: string;
    readonly now: Date;
    readonly secretDigest: string;
  }): Promise<InvitationOffer | null> {
    const {account, memberId, secretDigest} = command;
    const now = command.now.toISOString();
    return this.#database.run(Effect.gen(function*() {
      const sql = yield* SqlClient;
      return yield* sql.withTransaction(Effect.gen(function*() {
        const entered = yield* enterOffer(secretDigest, command.now);
        if (entered === null || entered.offer.email !== account.email) return null;
        const {installationId, offer} = entered;
        // Of two requests at the same time, only one removes the row.
        const used = yield* sql`DELETE FROM workspace_invitations
          WHERE installation_id = ${installationId} AND secret_digest = ${secretDigest}
          RETURNING id`;
        if (used.length === 0) return null;
        yield* sql`INSERT INTO installation_members (
            installation_id, id, email, display_name, role, status, created_at, updated_at
          ) VALUES (
            ${installationId}, ${memberId}, ${account.email}, ${account.displayName},
            ${offer.role}, ${memberStatuses.active}, ${now}, ${now}
          ) ON CONFLICT (installation_id, email) DO NOTHING`;
        const active = yield* sql`SELECT id FROM installation_members
          WHERE installation_id = ${installationId} AND email = ${account.email}
            AND status = ${memberStatuses.active}`;
        return active.length === 0 ? null : offer;
      }));
    }));
  }

  /** Run one transaction with the limits of one workspace. */
  #inInstallation<A, E>(
    installationId: string,
    program: Effect.Effect<A, E, SqlClient>,
  ): Promise<A> {
    return this.#database.run(Effect.gen(function*() {
      const sql = yield* SqlClient;
      return yield* sql.withTransaction(
        Effect.andThen(enterInstallation(installationId), program),
      );
    }));
  }
}

/**
 * Find the workspace of a secret, limit the transaction to it, and read the
 * offer. The answer is null for a secret that is unknown, old, or cancelled,
 * and for a removed workspace.
 */
const enterOffer = Effect.fn("PostgresInvitationRepository.enterOffer")(
  function*(secretDigest: string, now: Date) {
    const sql = yield* SqlClient;
    const found = z.array(z.object({installationId: z.string()})).parse(
      yield* sql.unsafe<object>(
        `SELECT installation_id AS "installationId"
         FROM ${serviceFunctions.invitationWorkspaces}($1)`,
        [secretDigest],
      ),
    )[0];
    if (found === undefined) return null;
    yield* enterInstallation(found.installationId);
    const offer = z.array(offerRowSchema).parse(yield* sql.unsafe<object>(
      `SELECT ${invitationColumns}, workspace.name AS "workspaceName",
         workspace.title AS "workspaceTitle"
       FROM ${validInvitations}
       JOIN workspaces AS workspace
         ON workspace.installation_id = invitation.installation_id
       WHERE invitation.installation_id = $1 AND invitation.secret_digest = $2
         AND invitation.expires_at > $3 AND workspace.status = $4`,
      [found.installationId, secretDigest, now.toISOString(), workspaceStatuses.active],
    ))[0];
    return offer === undefined
      ? null
      : {installationId: found.installationId, offer};
  },
);
