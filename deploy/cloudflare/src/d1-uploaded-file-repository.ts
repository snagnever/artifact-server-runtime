import type {UploadedFileRepository} from "../../../src/core/ports.js";
import {
  listParameters,
  reservationStatements,
  uploadedFileQueries,
} from "../../../src/storage/uploaded-file-queries.js";
import {
  fileQuotaFailure,
  reservationFromRows,
  uploadedFileFromRows,
  uploadedFilesFromRows,
} from "../../../src/storage/uploaded-file-row.js";

/** Store the records of uploaded files in one D1 database. */
export function createD1UploadedFileRepository(
  database: D1Database,
): UploadedFileRepository {
  const findFile: UploadedFileRepository["findFile"] = async (artifactId, fileId) =>
    uploadedFileFromRows(
      (await database.prepare(uploadedFileQueries.find).bind(artifactId, fileId).all())
        .results,
    );
  return {
    completeFile: async (artifactId, fileId, completedAt) => {
      const completed = await database.prepare(uploadedFileQueries.complete)
        .bind(completedAt, artifactId, fileId).first();
      return completed === null ? null : findFile(artifactId, fileId);
    },
    deleteFile: async (artifactId, fileId) =>
      await database.prepare(uploadedFileQueries.delete)
        .bind(artifactId, fileId).first() !== null,
    findFile,
    findReservation: async (artifactId, fileId) =>
      reservationFromRows(
        (await database.prepare(uploadedFileQueries.findReservation)
          .bind(artifactId, fileId).all()).results,
      ),
    listFiles: async (artifactId, after, limit) => {
      const {results} = await database.prepare(uploadedFileQueries.list)
        .bind(artifactId, ...listParameters(after, limit)).all();
      return uploadedFilesFromRows(results);
    },
    reserveFile: async (command) => {
      try {
        // One batch is one transaction, so a refused file changes nothing.
        const results = await database.batch(
          reservationStatements(command).map(([sql, parameters]) =>
            database.prepare(sql).bind(...parameters)
          ),
        );
        return results.at(-1)?.results.length === 1;
      } catch (cause) {
        throw fileQuotaFailure(cause, command.limits) ?? cause;
      }
    },
  };
}
