import {Effect} from "effect";
import {SqlClient} from "effect/unstable/sql/SqlClient";
import {z} from "zod";

import {accountIdentityProviderName} from "../core/account.js";
import {
  type AccountDeletion,
  deletedAgentName,
  deletedOwnerEmail,
  deletedPersonName,
} from "../core/account-deletion.js";
import {membershipRoles, principalKinds} from "../core/identity.js";
import {memberStatuses} from "../core/installation-identity.js";
import {accessSettings} from "../core/model.js";
import {workspaceStatuses} from "../core/workspace.js";
import {artifactRemovalStatements} from "./deleted-data-statements.js";
import type {WorkspaceSession} from "./postgres-account-repository.js";
import type {PostgresDatabase} from "./postgres-database.js";
import {enterInstallation, serviceFunctions} from "./postgres-row-security.js";
import {runStatements} from "./postgres-statement.js";

const idRowsSchema = z.array(z.object({id: z.string()}));
const installationRowsSchema = z.array(z.object({installationId: z.string()}));
const digestRowsSchema = z.array(z.object({tokenDigest: z.string()}));
const workspaceRowsSchema = z.array(z.object({
  name: z.string(),
  ownerEmail: z.string(),
  status: z.string(),
  title: z.string(),
}));
const privatePageRowsSchema = z.array(z.object({hasGitCopy: z.boolean(), id: z.string()}));
const ownerRowsSchema = z.array(z.object({email: z.string(), id: z.string()}));
const generatorRowsSchema = z.array(z.object({
  artifactId: z.string(),
  filesJson: z.string(),
  versionId: z.string(),
}));
const generatorFilesSchema = z.array(z.object({
  savedBy: z.object({name: z.string(), principalId: z.string()}).loose(),
}).loose());

interface Person {
  /** The address in the form of a member. */
  readonly email: string;
  readonly now: Date;
}

/** The deletion of a person from the accounts and from each workspace. */
export class PostgresPersonDeletion {
  readonly #database: PostgresDatabase;

  constructor(database: PostgresDatabase) {
    this.#database = database;
  }

  /**
   * Delete one person. One transaction changes the account and each workspace,
   * so a failure leaves the person as before. The only owner of an active
   * workspace cannot go, because nobody else can manage it.
   */
  delete({email, now}: Person): Promise<AccountDeletion<WorkspaceSession>> {
    return this.#database.run(Effect.gen(function*() {
      const sql = yield* SqlClient;
      return yield* sql.withTransaction(Effect.gen(function*() {
        // A login or a new workspace of this account waits for the end.
        const [account] = idRowsSchema.parse(
          yield* sql`SELECT id FROM accounts WHERE email = ${email} FOR UPDATE`,
        );
        const installations = installationRowsSchema.parse(yield* sql.unsafe<object>(
          `SELECT installation_id AS "installationId"
           FROM ${serviceFunctions.personWorkspaces}($1)
           UNION SELECT installation_id FROM workspaces WHERE owner_email = $1
           ORDER BY 1`,
          [email],
        )).map(({installationId}) => installationId);
        if (account === undefined && installations.length === 0) {
          return {kind: "unknown" as const};
        }
        const onlyOwned = (yield* Effect.forEach(installations, (installationId) =>
          Effect.andThen(
            enterInstallation(installationId),
            findOnlyOwned(installationId, email),
          ))).flat();
        if (onlyOwned.length > 0) {
          return {kind: "only_owner" as const, workspaces: onlyOwned};
        }
        const credentials = (yield* Effect.forEach(installations, (installationId) =>
          Effect.andThen(
            enterInstallation(installationId),
            deleteFromWorkspace(installationId, {email, now}),
          ))).flat();
        // The catalog and the accounts are above the workspaces.
        yield* enterInstallation("");
        if (account !== undefined) {
          yield* sql`UPDATE workspaces SET creator_account_id = NULL
            WHERE creator_account_id = ${account.id}`;
          yield* sql`DELETE FROM account_sessions WHERE account_id = ${account.id}`;
          yield* sql`DELETE FROM account_logins WHERE account_id = ${account.id}`;
          yield* sql`DELETE FROM accounts WHERE id = ${account.id}`;
        }
        return {
          kind: "deleted" as const,
          credentials,
          workspaces: installations.length,
        };
      }));
    }));
  }
}

/**
 * Find out if an active workspace has no other active owner. The lock is the
 * one of each change of a member, so two owners cannot leave at the same time.
 */
const findOnlyOwned = Effect.fn("PostgresPersonDeletion.findOnlyOwned")(
  function*(installationId: string, email: string) {
    const sql = yield* SqlClient;
    yield* sql`SELECT pg_advisory_xact_lock(
      hashtextextended(${`artifact-server:member-policy:${installationId}`}, 0)
    )`;
    const [workspace] = workspaceRowsSchema.parse(
      yield* sql`SELECT name, title, status, owner_email AS "ownerEmail"
        FROM workspaces WHERE installation_id = ${installationId}`,
    );
    if (workspace === undefined || workspace.status !== workspaceStatuses.active) return [];
    const owners = ownerRowsSchema.parse(yield* sql`SELECT id, email
      FROM installation_members
      WHERE installation_id = ${installationId} AND role = ${membershipRoles.owner}
        AND status = ${memberStatuses.active}`);
    if (owners.some((owner) => owner.email !== email)) return [];
    // Without owners, the workspace still waits for its first one.
    const isOwner = owners.length > 0 || workspace.ownerEmail === email;
    return isOwner ? [{name: workspace.name, title: workspace.title}] : [];
  },
);

/** Delete the person from one workspace, and give the ended sessions and keys. */
const deleteFromWorkspace = Effect.fn("PostgresPersonDeletion.deleteFromWorkspace")(
  function*(installationId: string, {email, now}: Person) {
    const sql = yield* SqlClient;
    const run = (text: string, ...values: readonly string[]) =>
      sql.unsafe<object>(text, [installationId, ...values]);
    const members = idRowsSchema.parse(yield* run(
      `SELECT id FROM installation_members WHERE installation_id = $1 AND email = $2
       UNION SELECT member_id FROM external_identities
       WHERE installation_id = $1 AND email = $2 AND provider = $3`,
      email,
      accountIdentityProviderName,
    ));
    const credentials = (yield* Effect.forEach(members, ({id}) =>
      deleteMember(installationId, id, now))).flat();
    yield* run(
      "DELETE FROM workspace_invitations WHERE installation_id = $1 AND email = $2",
      email,
    );
    yield* run(
      `UPDATE public_link_reports SET reporter_email = NULL
       WHERE installation_id = $1 AND reporter_email = $2`,
      email,
    );
    yield* run(
      `UPDATE workspaces SET owner_email = COALESCE((
         SELECT member.email FROM installation_members AS member
         WHERE member.installation_id = $1 AND member.role = $3 AND member.status = $4
         ORDER BY member.created_at, member.id LIMIT 1
       ), $5)
       WHERE installation_id = $1 AND owner_email = $2`,
      email,
      membershipRoles.owner,
      memberStatuses.active,
      deletedOwnerEmail,
    );
    return credentials;
  },
);

/** The keys that act as this person. A key of a service stays. */
const ownKeys = `installation_id = $1 AND principal_id = $2
  AND principal_kind = '${principalKinds.human}'`;

/** The rows that only this person uses. The value $2 is the ID of the member. */
const ownRows = [
  "artifact_page_questions WHERE installation_id = $1 AND principal_id = $2",
  "artifact_page_events WHERE installation_id = $1 AND principal_id = $2",
  "artifact_presence WHERE installation_id = $1 AND principal_id = $2",
  "artifact_documents WHERE installation_id = $1 AND scope = 'personal' AND owner_principal_id = $2",
  "artifact_collection_revisions WHERE installation_id = $1 AND owner_principal_id = $2",
  "artifact_document_batches WHERE installation_id = $1 AND principal_id = $2",
  "artifact_document_write_counts WHERE installation_id = $1 AND principal_id = $2",
  "artifact_viewers WHERE installation_id = $1 AND principal_id = $2",
  "artifact_pins WHERE installation_id = $1 AND principal_id = $2",
  "comment_mentions WHERE installation_id = $1 AND kind = 'member' AND target = $2",
  "comment_watches WHERE installation_id = $1 AND principal_id = $2",
  "content_bootstraps WHERE installation_id = $1 AND principal_id = $2",
  "content_sessions WHERE installation_id = $1 AND principal_id = $2",
  "project_people WHERE installation_id = $1 AND principal_id = $2",
  "registered_agents WHERE installation_id = $1 AND principal_id = $2",
  `managed_api_keys WHERE ${ownKeys}`,
  "workspace_invitations WHERE installation_id = $1 AND invited_by = $2",
  "application_sessions WHERE installation_id = $1 AND member_id = $2",
  "external_identities WHERE installation_id = $1 AND member_id = $2",
  "installation_members WHERE installation_id = $1 AND id = $2",
] as const;

/** The records of shared work that keep the name of the person: table, column, and owner. */
const savedNames = [
  ["comment_threads", "author_display_name", "author_principal_id"],
  ["comment_threads", "resolved_by_display_name", "resolved_by_principal_id"],
  ["comment_replies", "author_display_name", "author_principal_id"],
  ["agent_dispatches", "sender_display_name", "sender_principal_id"],
] as const;

/**
 * Delete one member. The work that other people use stays, with its random
 * member ID and without the name.
 */
const deleteMember = Effect.fn("PostgresPersonDeletion.deleteMember")(
  function*(installationId: string, memberId: string, now: Date) {
    const sql = yield* SqlClient;
    const run = (text: string, ...values: readonly string[]) =>
      sql.unsafe<object>(text, [installationId, memberId, ...values]);

    const credentials = digestRowsSchema.parse(yield* run(
      `SELECT token_digest AS "tokenDigest" FROM application_sessions
       WHERE installation_id = $1 AND member_id = $2
       UNION ALL SELECT secret_digest FROM managed_api_keys
       WHERE ${ownKeys}`,
    ));
    yield* deletePrivatePages(installationId, memberId, now);
    // Nobody answers for these pages now. An admin can open their links again.
    yield* run(
      `UPDATE artifacts SET access_setting = '${accessSettings.accountRequired}'
       WHERE installation_id = $1 AND owner_principal_id = $2
         AND access_setting = '${accessSettings.publicLink}'`,
    );
    yield* run(
      `UPDATE artifact_runtime AS runtime
       SET document_count = document_count - personal.documents,
         document_bytes = document_bytes - personal.bytes
       FROM (
         SELECT artifact_id, count(*) AS documents, sum(size_bytes) AS bytes
         FROM artifact_documents
         WHERE installation_id = $1 AND scope = 'personal' AND owner_principal_id = $2
         GROUP BY artifact_id
       ) AS personal
       WHERE runtime.installation_id = $1 AND runtime.artifact_id = personal.artifact_id`,
    );
    yield* Effect.forEach(savedNames, ([table, column, person]) => run(
      `UPDATE ${table} SET ${column} = $3 WHERE installation_id = $1 AND ${person} = $2`,
      deletedPersonName,
    ));
    yield* run(
      `UPDATE agent_dispatches AS dispatch SET agent_display_name = $3
       FROM registered_agents AS agent
       WHERE dispatch.installation_id = $1 AND agent.installation_id = $1
         AND agent.id = dispatch.agent_id AND agent.principal_id = $2`,
      deletedAgentName,
    );
    yield* removeGeneratorNames(installationId, memberId);
    // The cleanup of the uploads removes these files.
    yield* run(
      `UPDATE staged_uploads SET expires_at = $3
       WHERE installation_id = $1 AND principal_id = $2 AND expires_at > $3`,
      now.toISOString(),
    );
    yield* Effect.forEach(ownRows, (rows) => run(`DELETE FROM ${rows}`));
    // A shared document or a file still names the other visitor records.
    yield* run(
      `DELETE FROM artifact_visitors AS visitor
       WHERE visitor.installation_id = $1 AND visitor.principal_id = $2
         AND NOT EXISTS (
           SELECT 1 FROM artifact_documents AS document
           WHERE document.installation_id = $1
             AND document.artifact_id = visitor.artifact_id
             AND document.author_principal_id = $2
         ) AND NOT EXISTS (
           SELECT 1 FROM artifact_files AS file
           WHERE file.installation_id = $1
             AND file.artifact_id = visitor.artifact_id
             AND file.author_principal_id = $2
         )`,
    );
    return credentials.map(({tokenDigest}): WorkspaceSession => ({installationId, tokenDigest}));
  },
);

/** Remove the private pages of the person, with each record of them. */
const deletePrivatePages = Effect.fn("PostgresPersonDeletion.deletePrivatePages")(
  function*(installationId: string, memberId: string, now: Date) {
    const sql = yield* SqlClient;
    const pages = privatePageRowsSchema.parse(yield* sql`SELECT artifact.id,
        EXISTS (
          SELECT 1 FROM git_history_repositories AS repository
          WHERE repository.installation_id = ${installationId}
            AND repository.artifact_id = artifact.id AND repository.status <> 'deleted'
        ) AS "hasGitCopy"
      FROM artifacts AS artifact
      WHERE artifact.installation_id = ${installationId}
        AND artifact.owner_principal_id = ${memberId} AND artifact.restricted
      ORDER BY artifact.id FOR UPDATE OF artifact`);
    for (const {hasGitCopy, id} of pages) {
      if (hasGitCopy) {
        // The background work first deletes the Git copy, and then the page.
        yield* sql`UPDATE artifacts SET deleted_at = COALESCE(deleted_at, ${now.toISOString()})
          WHERE installation_id = ${installationId} AND id = ${id}`;
      } else {
        yield* runStatements(artifactRemovalStatements("postgres", installationId, id));
      }
    }
  },
);

/** The files of a generator are one JSON text with the names of their authors. */
const removeGeneratorNames = Effect.fn("PostgresPersonDeletion.removeGeneratorNames")(
  function*(installationId: string, memberId: string) {
    const sql = yield* SqlClient;
    const generators = generatorRowsSchema.parse(yield* sql`SELECT
        artifact_id AS "artifactId", version_id AS "versionId", files_json AS "filesJson"
      FROM artifact_generators
      WHERE installation_id = ${installationId}
        AND strpos(files_json, ${memberId}) > 0 FOR UPDATE`);
    yield* Effect.forEach(generators, ({artifactId, filesJson, versionId}) => {
      const files = generatorFilesSchema.parse(JSON.parse(filesJson));
      for (const {savedBy} of files) {
        if (savedBy.principalId === memberId) savedBy.name = deletedPersonName;
      }
      return sql`UPDATE artifact_generators SET files_json = ${JSON.stringify(files)}
        WHERE installation_id = ${installationId}
          AND artifact_id = ${artifactId} AND version_id = ${versionId}`;
    });
  },
);
