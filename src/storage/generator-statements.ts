import {z} from "zod";

import {
  type GeneratorContent,
  type GeneratorRepository,
  generatorWarningKinds,
  type SavedGenerator,
} from "../core/generator.js";
import {type SqliteBatch, statement} from "./sqlite-statement.js";

const generatorRowSchema = z.object({
  command: z.string().nullable(),
  entryPath: z.string(),
  filesJson: z.string(),
  savedAt: z.string(),
  versionId: z.string(),
  versionNumber: z.number().int().positive(),
  warningsJson: z.string(),
});

const storedFilesSchema = z.array(z.object({
  mediaType: z.string(),
  path: z.string(),
  savedBy: z.object({name: z.string(), principalId: z.string()}),
  sha256: z.string(),
  size: z.number().int().nonnegative(),
}));

const storedWarningsSchema = z.array(z.object({
  kind: z.enum(generatorWarningKinds),
  line: z.number().int().positive(),
  path: z.string().nullable(),
}));

/** Read the generator in the first row of a query of any database. */
export function generatorFrom(
  rows: readonly unknown[] | undefined,
): SavedGenerator | null {
  const row = generatorRowSchema.nullable().parse(rows?.[0] ?? null);
  return row === null ? null : {
    command: row.command,
    entryPath: row.entryPath,
    files: storedFilesSchema.parse(JSON.parse(row.filesJson)),
    savedAt: row.savedAt,
    versionId: row.versionId,
    versionNumber: row.versionNumber,
    warnings: storedWarningsSchema.parse(JSON.parse(row.warningsJson)),
  };
}

/** The values of the columns entry_path to saved_at, in this order. */
export function generatorValues(
  {command, entryPath, files, savedAt, warnings}: GeneratorContent,
) {
  return [
    entryPath,
    command,
    JSON.stringify(files),
    JSON.stringify(warnings),
    savedAt,
  ] as const;
}

/** Store generators in SQLite, or in D1. Each change is one batch. */
export function createSqliteGeneratorRepository(
  batch: SqliteBatch,
): GeneratorRepository {
  return {
    deleteGenerators: async (projectId, artifactId) => {
      const [deleted] = await batch([statement(
        `DELETE FROM artifact_generators
         WHERE artifact_id = ? AND EXISTS (
           SELECT 1 FROM artifacts AS artifact
           WHERE artifact.id = artifact_generators.artifact_id
             AND artifact.project_id = ? AND artifact.deleted_at IS NULL
         )
         RETURNING version_id`,
        artifactId,
        projectId,
      )]);
      return deleted?.length ?? 0;
    },

    findGenerator: async (artifactId, versionId) => {
      const [rows] = await batch([statement(
        `SELECT generator.command, generator.entry_path AS entryPath,
           generator.files_json AS filesJson, generator.saved_at AS savedAt,
           generator.warnings_json AS warningsJson,
           saved.id AS versionId, saved.number AS versionNumber
         FROM versions AS requested
         JOIN versions AS saved ON saved.artifact_id = requested.artifact_id
           AND saved.number <= requested.number
         JOIN artifact_generators AS generator
           ON generator.artifact_id = saved.artifact_id
           AND generator.version_id = saved.id
         WHERE requested.artifact_id = ? AND requested.id = ?
         ORDER BY saved.number DESC
         LIMIT 1`,
        artifactId,
        versionId,
      )]);
      return generatorFrom(rows);
    },

    saveGenerator: async ({artifactId, projectId, versionId, ...content}) => {
      const current = `artifact.id = ? AND artifact.project_id = ?
        AND artifact.current_version_id = ? AND artifact.deleted_at IS NULL`;
      const values = [artifactId, projectId, versionId] as const;
      const [, rows] = await batch([
        statement(
          `INSERT INTO artifact_generators (
             artifact_id, version_id, entry_path, command, files_json,
             warnings_json, saved_at
           )
           SELECT artifact.id, artifact.current_version_id, ?, ?, ?, ?, ?
           FROM artifacts AS artifact WHERE ${current}
           ON CONFLICT (artifact_id, version_id) DO UPDATE SET
             entry_path = excluded.entry_path,
             command = excluded.command,
             files_json = excluded.files_json,
             warnings_json = excluded.warnings_json,
             saved_at = excluded.saved_at`,
          ...generatorValues(content),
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
