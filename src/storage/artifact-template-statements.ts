import type {ArtifactTemplateRepository} from "../core/artifact-template.js";
import {artifactActionKinds} from "../core/model.js";
import type {CommitNewArtifact} from "../core/ports.js";
import {runtimeColumns} from "./artifact-runtime-row.js";
import {
  listedTemplateRowSchema,
  templateOriginRowSchema,
  templateRowSchema,
} from "./artifact-template-row.js";
import {restrictedScopeParameters} from "./restricted-access-storage.js";
import {
  readableArtifact,
  type SqliteBatch,
  type SqliteStatement,
  statement,
} from "./sqlite-statement.js";

/** Store what a new artifact gets from its template, in its transaction. */
export function templateCommitStatements(
  {artifactId, createdAt, projectId, template}: CommitNewArtifact,
): readonly SqliteStatement[] {
  if (template === undefined) return [];
  const {declarationHash, declarationJson} = runtimeColumns(template);
  return [
    statement(
      `INSERT INTO artifact_origins (
         artifact_id, template_artifact_id, template_version_id
       ) VALUES (?, ?, ?)`,
      artifactId,
      template.artifactId,
      template.versionId,
    ),
    ...template.runtime === null ? [] : [statement(
      `INSERT INTO artifact_runtime (
         artifact_id, project_id, declaration_json, declaration_hash, updated_at
       ) VALUES (?, ?, ?, ?, ?)`,
      artifactId,
      projectId,
      declarationJson,
      declarationHash,
      createdAt,
    )],
  ];
}

/** Store templates in SQLite, or in D1. Each change is one batch. */
export function createSqliteArtifactTemplateRepository(
  batch: SqliteBatch,
): ArtifactTemplateRepository {
  return {
    findOrigin: async (artifactId) => {
      const [rows] = await batch([statement(
        `SELECT origin.template_artifact_id AS artifactId,
           template.project_id AS projectId,
           origin.template_version_id AS versionId
         FROM artifact_origins AS origin
         JOIN artifacts AS template ON template.id = origin.template_artifact_id
         WHERE origin.artifact_id = ?`,
        artifactId,
      )]);
      return templateOriginRowSchema.nullable().parse(rows?.[0] ?? null);
    },

    findTemplate: async (artifactId) => {
      const [rows] = await batch([statement(
        "SELECT description FROM artifact_templates WHERE artifact_id = ?",
        artifactId,
      )]);
      return templateRowSchema.nullable().parse(rows?.[0] ?? null)?.description ??
        null;
    },

    listTemplates: async (projectId, restrictedScope) => {
      const [rows] = await batch([statement(
        `SELECT artifact.id AS artifactId, artifact.project_id AS projectId,
           artifact.name AS name, template.description AS description,
           artifact.current_version_id AS currentVersionId
         FROM artifact_templates AS template
         JOIN artifacts AS artifact ON artifact.id = template.artifact_id
         WHERE artifact.project_id = ? AND ${readableArtifact}
         ORDER BY artifact.search_name, artifact.id`,
        projectId,
        ...restrictedScopeParameters(restrictedScope),
      )]);
      return listedTemplateRowSchema.array().parse(rows);
    },

    setTemplate: async ({
      artifactId,
      author,
      description,
      maximumTemplates,
      projectId,
    }) => {
      const allowed = `artifact.id = ? AND artifact.project_id = ?
        AND artifact.deleted_at IS NULL AND (
          ? IS NULL
          OR EXISTS (SELECT 1 FROM artifact_templates WHERE artifact_id = artifact.id)
          OR (
            SELECT count(*) FROM artifact_templates AS template
            JOIN artifacts AS other ON other.id = template.artifact_id
            WHERE other.project_id = artifact.project_id
          ) < ?
        )`;
      const values = [artifactId, projectId, description, maximumTemplates] as const;
      const [, , rows] = await batch([
        // A repeated call changes nothing, so it records no action.
        statement(
          `INSERT INTO actions (
             id, project_id, artifact_id, version_id, action, principal_id,
             authorized_by_principal_id, idempotency_key, created_at
           )
           SELECT lower(hex(randomblob(16))), project_id, id, current_version_id,
             ?, ?, ?, ? || ':' || lower(hex(randomblob(16))), ?
           FROM artifacts AS artifact
           WHERE ${allowed} AND (
             SELECT description FROM artifact_templates WHERE artifact_id = artifact.id
           ) IS NOT ?`,
          artifactActionKinds.changeTemplate,
          author.principalId,
          author.authorizedByPrincipalId,
          artifactActionKinds.changeTemplate,
          author.changedAt,
          ...values,
          description,
        ),
        description === null
          ? statement(
            "DELETE FROM artifact_templates WHERE artifact_id = ?",
            artifactId,
          )
          : statement(
            `INSERT INTO artifact_templates (artifact_id, description, marked_at)
             SELECT artifact.id, ?, ? FROM artifacts AS artifact WHERE ${allowed}
             ON CONFLICT (artifact_id) DO UPDATE SET description = excluded.description`,
            description,
            author.changedAt,
            ...values,
          ),
        statement(
          `SELECT 1 AS saved WHERE (
             SELECT description FROM artifact_templates WHERE artifact_id = ?
           ) IS ?`,
          artifactId,
          description,
        ),
      ]);
      return rows?.length === 1;
    },
  };
}
