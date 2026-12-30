import {z} from "zod";

import type {StorageUsageRepository} from "../core/service-limits.js";
import {type SqliteBatch, statement} from "./sqlite-statement.js";

const usageRowsSchema = z.tuple([z.object({
  bytes: z.coerce.number().nonnegative(),
  files: z.coerce.number().nonnegative(),
  stagedBytes: z.coerce.number().nonnegative(),
})]);

/**
 * Read the storage of one installation. SQLite, D1, and Postgres use the same
 * statement. The store keeps one copy of equal files, so they count one time.
 */
export function createStorageUsageRepository(
  batch: SqliteBatch,
  installationId: string,
  dialect: "postgres" | "sqlite" = "sqlite",
): StorageUsageRepository {
  const postgres = dialect === "postgres";
  const own = (alias: string) => postgres ? `${alias}.installation_id = ?` : "1 = 1";
  const generatorFiles = postgres
    ? `SELECT file ->> 'sha256' AS sha256, CAST(file ->> 'size' AS BIGINT) AS size
       FROM artifact_generators AS generator,
         json_array_elements(generator.files_json::json) AS file`
    : `SELECT json_extract(file.value, '$.sha256') AS sha256,
         json_extract(file.value, '$.size') AS size
       FROM artifact_generators AS generator, json_each(generator.files_json) AS file`;
  const plannedFiles = `FROM staged_uploads AS upload
    JOIN staged_upload_files AS planned ON planned.upload_id = upload.id
      ${postgres ? "AND planned.installation_id = upload.installation_id" : ""}
    WHERE ${own("upload")}`;
  const usage = statement(
    `SELECT
       (SELECT COALESCE(SUM(stored.size), 0) FROM (
         SELECT entry.sha256 AS sha256, entry.size AS size
         FROM manifest_entries AS entry WHERE ${own("entry")}
         UNION SELECT uploaded.sha256, uploaded.size_bytes
         FROM artifact_files AS uploaded WHERE ${own("uploaded")}
         UNION ${generatorFiles} WHERE ${own("generator")}
         UNION SELECT planned.sha256, planned.size ${plannedFiles}
           AND upload.status = 'open'
       ) AS stored) AS bytes,
       (SELECT COUNT(*) FROM manifest_entries AS entry WHERE ${own("entry")}) AS files,
       (SELECT COALESCE(SUM(planned.size), 0) ${plannedFiles}) AS "stagedBytes"`,
    ...postgres ? Array.from({length: 6}, () => installationId) : [],
  );
  return {
    readStorageUsage: async () => {
      const [rows] = await batch([usage]);
      return usageRowsSchema.parse(rows)[0];
    },
  };
}
