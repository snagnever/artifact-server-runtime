import {z} from "zod";

import type {DesignSystemRepository} from "../core/design-system.js";
import {restrictedScopeParameters} from "./restricted-access-storage.js";
import {readableArtifact, type SqliteBatch, statement} from "./sqlite-statement.js";

/** One listed design system of every database. */
export const designSystemRowSchema = z.object({
  artifactId: z.string(),
  currentVersionId: z.string(),
  description: z.string().nullable(),
  entryPath: z.string(),
  name: z.string(),
  projectId: z.string(),
  projectName: z.string(),
});

/** Store design systems in SQLite, or in D1. Each change is one batch. */
export function createSqliteDesignSystemRepository(
  batch: SqliteBatch,
): DesignSystemRepository {
  return {
    listDesignSystems: async (restrictedScope, limit) => {
      const [rows] = await batch([statement(
        `SELECT artifact.id AS artifactId, artifact.name AS name,
           artifact.current_version_id AS currentVersionId,
           version.description AS description, version.entry_path AS entryPath,
           project.id AS projectId, project.name AS projectName
         FROM project_design_systems AS chosen
         JOIN projects AS project ON project.id = chosen.project_id
         JOIN artifacts AS artifact ON artifact.id = chosen.artifact_id
         JOIN versions AS version ON version.id = artifact.current_version_id
         WHERE project.archived_at IS NULL AND ${readableArtifact}
         ORDER BY project.name, project.id
         LIMIT ?`,
        ...restrictedScopeParameters(restrictedScope),
        limit,
      )]);
      return designSystemRowSchema.array().parse(rows);
    },

    setDesignSystem: async ({artifactId, chosenAt, projectId}) => {
      if (artifactId === null) {
        await batch([statement(
          "DELETE FROM project_design_systems WHERE project_id = ?",
          projectId,
        )]);
        return true;
      }
      const [, rows] = await batch([
        statement(
          `INSERT INTO project_design_systems (project_id, artifact_id, chosen_at)
           SELECT artifact.project_id, artifact.id, ? FROM artifacts AS artifact
           WHERE artifact.id = ? AND artifact.project_id = ?
             AND artifact.deleted_at IS NULL
           ON CONFLICT (project_id) DO UPDATE SET
             artifact_id = excluded.artifact_id,
             chosen_at = excluded.chosen_at`,
          chosenAt,
          artifactId,
          projectId,
        ),
        statement(
          `SELECT 1 AS saved FROM project_design_systems
           WHERE project_id = ? AND artifact_id = ?`,
          projectId,
          artifactId,
        ),
      ]);
      return rows?.length === 1;
    },
  };
}
