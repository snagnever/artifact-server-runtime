import {Effect} from "effect";
import {SqlClient} from "effect/unstable/sql/SqlClient";

import type {
  ReserveUploadedFile,
  UploadedFileRepository,
  UploadedFileReservation,
} from "../core/ports.js";
import type {
  StoredUploadedFile,
  UploadedFilePosition,
} from "../core/uploaded-files.js";
import type {PostgresDatabase} from "./postgres-database.js";
import {
  fileQuotaFailure,
  reservationFromRows,
  uploadedFileFromRows,
  uploadedFilesFromRows,
} from "./uploaded-file-row.js";

const completeFile = `
  SELECT file.file_id AS "id", file.name AS "name",
    file.media_type AS "mediaType", file.size_bytes AS "size",
    file.sha256 AS "sha256", file.created_at AS "createdAt",
    file.author_principal_id AS "authorPrincipalId",
    visitor.visitor_id AS "author"
  FROM artifact_files AS file
  JOIN artifact_visitors AS visitor
    ON visitor.installation_id = file.installation_id
    AND visitor.artifact_id = file.artifact_id
    AND visitor.principal_id = file.author_principal_id
  WHERE file.installation_id = $1 AND file.artifact_id = $2
    AND file.upload_expires_at IS NULL`;

/** What the removal of files subtracts from the counters of the artifact. */
interface RemovedFiles {
  readonly bytes: string;
  readonly files: string;
}

/**
 * Stores the records of uploaded files in one trusted installation of a shared
 * Postgres database. As for documents, each change of the counters locks the
 * `artifact_runtime` row of the artifact first.
 */
export class PostgresUploadedFileRepository implements UploadedFileRepository {
  readonly #database: PostgresDatabase;
  readonly #installationId: string;

  constructor(database: PostgresDatabase, installationId: string) {
    this.#database = database;
    this.#installationId = installationId;
  }

  async completeFile(
    artifactId: string,
    fileId: string,
    completedAt: string,
  ): Promise<StoredUploadedFile | null> {
    const completed = await this.#query(
      `UPDATE artifact_files
       SET created_at = $4, upload_expires_at = NULL, upload_grant_digest = NULL
       WHERE installation_id = $1 AND artifact_id = $2 AND file_id = $3
         AND upload_expires_at IS NOT NULL
       RETURNING file_id`,
      [this.#installationId, artifactId, fileId, completedAt],
    );
    return completed.length === 0 ? null : this.findFile(artifactId, fileId);
  }

  async deleteFile(artifactId: string, fileId: string): Promise<boolean> {
    const installationId = this.#installationId;
    return this.#database.run(Effect.gen({self: this}, function*() {
      const sql = yield* SqlClient;
      return yield* sql.withTransaction(Effect.gen({self: this}, function*() {
        yield* sql`SELECT 1 FROM artifact_runtime
          WHERE installation_id = ${installationId}
            AND artifact_id = ${artifactId}
          FOR UPDATE`;
        const removed = yield* this.#remove(
          artifactId,
          "file_id = $3",
          fileId,
        );
        return removed > 0;
      }));
    }));
  }

  async findFile(
    artifactId: string,
    fileId: string,
  ): Promise<StoredUploadedFile | null> {
    const rows = await this.#query(
      `${completeFile} AND file.file_id = $3`,
      [this.#installationId, artifactId, fileId],
    );
    return uploadedFileFromRows(rows);
  }

  async findReservation(
    artifactId: string,
    fileId: string,
  ): Promise<UploadedFileReservation | null> {
    const rows = await this.#query(
      `SELECT file.upload_expires_at AS "expiresAt",
         file.upload_grant_digest AS "grantDigest",
         file.media_type AS "mediaType",
         project.archived_at AS "projectArchivedAt",
         file.sha256 AS "sha256", file.size_bytes AS "size"
       FROM artifact_files AS file
       JOIN artifact_runtime AS runtime
         ON runtime.installation_id = file.installation_id
         AND runtime.artifact_id = file.artifact_id
       JOIN projects AS project
         ON project.installation_id = runtime.installation_id
         AND project.id = runtime.project_id
       WHERE file.installation_id = $1 AND file.artifact_id = $2
         AND file.file_id = $3 AND file.upload_expires_at IS NOT NULL`,
      [this.#installationId, artifactId, fileId],
    );
    return reservationFromRows(rows);
  }

  async listFiles(
    artifactId: string,
    after: UploadedFilePosition | null,
    limit: number,
  ): Promise<readonly StoredUploadedFile[]> {
    const target = [this.#installationId, artifactId, limit];
    const rows = after === null
      ? await this.#query(
        `${completeFile}
         ORDER BY file.created_at DESC, file.file_id DESC
         LIMIT $3`,
        target,
      )
      : await this.#query(
        `${completeFile} AND (file.created_at, file.file_id) < ($4, $5)
         ORDER BY file.created_at DESC, file.file_id DESC
         LIMIT $3`,
        [...target, after.createdAt, after.id],
      );
    return uploadedFilesFromRows(rows);
  }

  async reserveFile(command: ReserveUploadedFile): Promise<boolean> {
    try {
      return await this.#database.run(this.#reserve(command));
    } catch (cause) {
      throw fileQuotaFailure(cause, command.limits) ?? cause;
    }
  }

  #reserve(command: ReserveUploadedFile) {
    const installationId = this.#installationId;
    const {artifactId, createdAt, limits, principalId} = command;
    return Effect.gen({self: this}, function*() {
      const sql = yield* SqlClient;
      return yield* sql.withTransaction(Effect.gen({self: this}, function*() {
        const allowed = yield* sql`SELECT 1
          FROM artifact_runtime AS runtime
          JOIN projects AS project
            ON project.installation_id = runtime.installation_id
            AND project.id = runtime.project_id
          WHERE runtime.installation_id = ${installationId}
            AND runtime.artifact_id = ${artifactId}
            AND runtime.project_id = ${command.projectId}
            AND runtime.declaration_hash = ${command.declarationHash}
            AND project.archived_at IS NULL
          FOR UPDATE OF runtime
          FOR SHARE OF project`;
        if (allowed.length !== 1) return false;
        yield* this.#remove(artifactId, "upload_expires_at <= $3", createdAt);
        yield* sql`UPDATE artifact_runtime
          SET file_count = file_count + 1,
            file_bytes = file_bytes + ${command.size},
            maximum_file_count = ${limits.files},
            maximum_file_bytes = ${limits.filesBytes}
          WHERE installation_id = ${installationId}
            AND artifact_id = ${artifactId}`;
        yield* sql`INSERT INTO artifact_visitors (
            installation_id, artifact_id, principal_id, visitor_id, created_at
          ) VALUES (
            ${installationId}, ${artifactId}, ${principalId},
            ${command.visitorId}, ${createdAt}
          ) ON CONFLICT (installation_id, artifact_id, principal_id) DO NOTHING`;
        yield* sql`INSERT INTO artifact_files (
            installation_id, artifact_id, file_id, name, media_type, size_bytes,
            sha256, author_principal_id, created_at, upload_expires_at,
            upload_grant_digest
          ) VALUES (
            ${installationId}, ${artifactId}, ${command.fileId}, ${command.name},
            ${command.mediaType}, ${command.size}, ${command.sha256},
            ${principalId}, ${createdAt}, ${command.expiresAt},
            ${command.grantDigest}
          )`;
        return true;
      }));
    });
  }

  /** Remove files and count the removal. Returns the number of files. */
  #remove(
    artifactId: string,
    condition: "file_id = $3" | "upload_expires_at <= $3",
    value: string,
  ) {
    const installationId = this.#installationId;
    return Effect.gen(function*() {
      const sql = yield* SqlClient;
      const [removed] = yield* sql.unsafe<RemovedFiles>(
        `WITH removed AS (
           DELETE FROM artifact_files
           WHERE installation_id = $1 AND artifact_id = $2 AND ${condition}
           RETURNING size_bytes
         )
         SELECT count(*) AS "files", coalesce(sum(size_bytes), 0) AS "bytes"
         FROM removed`,
        [installationId, artifactId, value],
      );
      const files = Number(removed?.files ?? 0);
      if (files > 0) {
        yield* sql`UPDATE artifact_runtime
          SET file_count = file_count - ${files},
            file_bytes = file_bytes - ${Number(removed?.bytes ?? 0)}
          WHERE installation_id = ${installationId}
            AND artifact_id = ${artifactId}`;
      }
      return files;
    });
  }

  #query(
    statement: string,
    parameters: readonly (number | string)[],
  ): Promise<readonly object[]> {
    return this.#database.run(Effect.gen(function*() {
      const sql = yield* SqlClient;
      return yield* sql.unsafe<object>(statement, parameters);
    }));
  }
}
