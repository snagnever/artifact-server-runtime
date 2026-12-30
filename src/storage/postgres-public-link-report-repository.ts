import {Effect} from "effect";
import {SqlClient} from "effect/unstable/sql/SqlClient";
import {z} from "zod";

import {memberStatuses} from "../core/installation-identity.js";
import {accessSettings} from "../core/model.js";
import {
  maximumOpenReportsPerPage,
  maximumOpenReportsPerWorkspace,
  type OperatorPublicLinkReport,
  type PageAddress,
  type PublicLinkReportReason,
  publicLinkReportReasons,
} from "../core/public-link-report.js";
import type {PostgresDatabase} from "./postgres-database.js";
import {enterInstallation} from "./postgres-row-security.js";

const pageRowSchema = z.object({
  artifactId: z.string(),
  opensPublicly: z.boolean(),
  projectId: z.string(),
});
const reportRowSchema = z.object({
  artifactId: z.string(),
  artifactName: z.string(),
  createdAt: z.string(),
  currentVersionId: z.string(),
  details: z.string(),
  dismissedAt: z.string().nullable(),
  id: z.string(),
  projectId: z.string(),
  reason: z.enum([
    publicLinkReportReasons.copyright,
    publicLinkReportReasons.deception,
    publicLinkReportReasons.other,
    publicLinkReportReasons.personalData,
  ]),
  reporterEmail: z.string().nullable(),
});
const openReportsSchema = z.tuple([
  z.object({page: z.coerce.number(), workspace: z.coerce.number()}),
]);

/** The same rule as `mayServePublicly`, for the rows of a list. */
const opensPublicly = `artifact.access_setting = '${accessSettings.publicLink}'
  AND NOT EXISTS (
    SELECT 1 FROM installation_members AS owner
    WHERE owner.installation_id = artifact.installation_id
      AND owner.id = artifact.owner_principal_id
      AND owner.status <> '${memberStatuses.active}'
  )`;

/** One artifact of an address, and whether its public link works. */
export type AddressedPage = z.infer<typeof pageRowSchema>;

/** The reports about the public pages of the workspaces. */
export class PostgresPublicLinkReportRepository {
  readonly #database: PostgresDatabase;

  constructor(database: PostgresDatabase) {
    this.#database = database;
  }

  /** Find the live artifact of an address in one workspace. */
  findPage(installationId: string, address: PageAddress): Promise<AddressedPage | null> {
    return this.#inInstallation(installationId, Effect.gen(function*() {
      const sql = yield* SqlClient;
      const [condition, value] = address.kind === "artifact"
        ? ["artifact.id = $2", address.artifactId]
        : ["version.content_token = $2", address.contentToken];
      // The public link opens only the current version.
      const rows = yield* sql.unsafe<object>(
        `SELECT artifact.id AS "artifactId", artifact.project_id AS "projectId",
           ${opensPublicly} AND version.id = artifact.current_version_id AS "opensPublicly"
         FROM artifacts AS artifact
         JOIN versions AS version
           ON version.installation_id = artifact.installation_id
          AND version.artifact_id = artifact.id
         WHERE artifact.installation_id = $1 AND artifact.deleted_at IS NULL
           AND ${condition}
         ORDER BY version.id = artifact.current_version_id DESC LIMIT 1`,
        [installationId, value],
      );
      return z.array(pageRowSchema).parse(rows)[0] ?? null;
    }));
  }

  /** Keep one report, if the page and the workspace do not have too many. */
  create(command: {
    readonly artifactId: string;
    readonly details: string;
    readonly id: string;
    readonly installationId: string;
    readonly now: Date;
    readonly reason: PublicLinkReportReason;
    readonly reporterEmail: string | null;
  }): Promise<void> {
    const {artifactId, installationId} = command;
    return this.#inInstallation(installationId, Effect.gen(function*() {
      const sql = yield* SqlClient;
      // Reports of one workspace wait here, so the count stays correct.
      yield* sql`SELECT pg_advisory_xact_lock(hashtext(${`report:${installationId}`}))`;
      const [open] = openReportsSchema.parse(yield* sql.unsafe<object>(
        `SELECT COUNT(*) FILTER (WHERE artifact_id = $2) AS page, COUNT(*) AS workspace
         FROM public_link_reports
         WHERE installation_id = $1 AND dismissed_at IS NULL`,
        [installationId, artifactId],
      ));
      if (
        open.page >= maximumOpenReportsPerPage ||
        open.workspace >= maximumOpenReportsPerWorkspace
      ) return;
      yield* sql`INSERT INTO public_link_reports (
          installation_id, id, artifact_id, reason, details, reporter_email, created_at
        ) VALUES (
          ${installationId}, ${command.id}, ${artifactId}, ${command.reason},
          ${command.details}, ${command.reporterEmail}, ${command.now.toISOString()}
        )`;
    }));
  }

  /** Read the reports about pages that are public now, the newest one first. */
  list(installationId: string, query: {
    /** Also the reports that an admin of the workspace dismissed. */
    readonly dismissed: boolean;
    readonly limit: number;
  }): Promise<readonly OperatorPublicLinkReport[]> {
    return this.#inInstallation(installationId, Effect.gen(function*() {
      const sql = yield* SqlClient;
      const rows = yield* sql.unsafe<object>(
        `SELECT report.id, report.reason, report.details,
           report.reporter_email AS "reporterEmail", report.created_at AS "createdAt",
           report.dismissed_at AS "dismissedAt", artifact.id AS "artifactId",
           artifact.name AS "artifactName", artifact.project_id AS "projectId",
           artifact.current_version_id AS "currentVersionId"
         FROM public_link_reports AS report
         JOIN artifacts AS artifact
           ON artifact.installation_id = report.installation_id
          AND artifact.id = report.artifact_id
         WHERE report.installation_id = $1 AND artifact.deleted_at IS NULL
           AND ${opensPublicly} AND ($2::boolean OR report.dismissed_at IS NULL)
         ORDER BY report.created_at DESC, report.id LIMIT $3`,
        [installationId, query.dismissed, query.limit],
      );
      return z.array(reportRowSchema).parse(rows);
    }));
  }

  /** Dismiss one open report. The answer is false when it does not exist. */
  dismiss(command: {
    readonly id: string;
    readonly installationId: string;
    readonly now: Date;
    readonly principalId: string;
  }): Promise<boolean> {
    const {id, installationId} = command;
    return this.#inInstallation(installationId, Effect.gen(function*() {
      const sql = yield* SqlClient;
      const changed = yield* sql`UPDATE public_link_reports
        SET dismissed_at = ${command.now.toISOString()},
          dismissed_by_principal_id = ${command.principalId}
        WHERE installation_id = ${installationId} AND id = ${id} AND dismissed_at IS NULL
        RETURNING id`;
      return changed.length > 0;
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
