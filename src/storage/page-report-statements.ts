import {z} from "zod";

import {
  type PageReport,
  pageErrorKinds,
  type PageReportRepository,
} from "../core/page-report.js";
import {type SqliteBatch, statement} from "./sqlite-statement.js";

const pageReportRowSchema = z.object({
  errorsJson: z.string(),
  openedAt: z.string(),
});

const storedErrorsSchema = z.array(z.object({
  kind: z.enum(pageErrorKinds),
  line: z.number().int().nullable(),
  message: z.string(),
  path: z.string(),
  source: z.string().nullable(),
}));

/** Read the report in the first row of a query of any database. */
export function pageReportFrom(rows: readonly unknown[] | undefined): PageReport | null {
  const row = pageReportRowSchema.nullable().parse(rows?.[0] ?? null);
  return row === null ? null : {
    errors: storedErrorsSchema.parse(JSON.parse(row.errorsJson)),
    openedAt: row.openedAt,
  };
}

/** Store page reports in SQLite, or in D1. Each change is one batch. */
export function createSqlitePageReportRepository(
  batch: SqliteBatch,
): PageReportRepository {
  return {
    findPageReport: async (artifactId) => {
      const [rows] = await batch([statement(
        `SELECT report.errors_json AS errorsJson, report.opened_at AS openedAt
         FROM artifact_page_reports AS report
         JOIN artifacts AS artifact ON artifact.id = report.artifact_id
           AND artifact.current_version_id = report.version_id
         WHERE report.artifact_id = ?`,
        artifactId,
      )]);
      return pageReportFrom(rows);
    },

    savePageReport: async ({artifactId, errors, openedAt, projectId, versionId}) => {
      const current = `artifact.id = ? AND artifact.project_id = ?
        AND artifact.current_version_id = ? AND artifact.deleted_at IS NULL`;
      const values = [artifactId, projectId, versionId] as const;
      const [, rows] = await batch([
        statement(
          `INSERT INTO artifact_page_reports (
             artifact_id, version_id, errors_json, opened_at
           )
           SELECT artifact.id, artifact.current_version_id, ?, ?
           FROM artifacts AS artifact WHERE ${current}
           ON CONFLICT (artifact_id) DO UPDATE SET
             version_id = excluded.version_id,
             errors_json = excluded.errors_json,
             opened_at = excluded.opened_at`,
          JSON.stringify(errors),
          openedAt,
          ...values,
        ),
        statement(
          `SELECT 1 AS saved FROM artifacts AS artifact WHERE ${current}`,
          ...values,
        ),
      ]);
      return rows?.length === 1;
    },
  };
}
