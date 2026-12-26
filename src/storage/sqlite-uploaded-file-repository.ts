import {DatabaseSync} from "node:sqlite";

import type {
  ReserveUploadedFile,
  UploadedFileRepository,
  UploadedFileReservation,
} from "../core/ports.js";
import type {
  StoredUploadedFile,
  UploadedFilePosition,
} from "../core/uploaded-files.js";
import {
  listParameters,
  reservationStatements,
  uploadedFileQueries,
} from "./uploaded-file-queries.js";
import {
  fileQuotaFailure,
  reservationFromRows,
  uploadedFileFromRows,
  uploadedFilesFromRows,
} from "./uploaded-file-row.js";

/**
 * Stores the records of uploaded files in the SQLite database of one
 * installation.
 *
 * `SqliteArtifactRepository` creates the table and deletes the records of a
 * deleted artifact, so open it on the same path first.
 */
export class SqliteUploadedFileRepository implements UploadedFileRepository {
  readonly #database: DatabaseSync;

  constructor(databasePath: string) {
    this.#database = new DatabaseSync(databasePath, {
      allowExtension: false,
      enableForeignKeyConstraints: true,
      timeout: 5_000,
    });
    this.#database.enableDefensive(true);
    this.#database.exec("PRAGMA synchronous = FULL;");
  }

  close(): void {
    this.#database.close();
  }

  async completeFile(
    artifactId: string,
    fileId: string,
    completedAt: string,
  ): Promise<StoredUploadedFile | null> {
    const completed = this.#database.prepare(uploadedFileQueries.complete)
      .get(completedAt, artifactId, fileId);
    return completed === undefined ? null : this.findFile(artifactId, fileId);
  }

  async deleteFile(artifactId: string, fileId: string): Promise<boolean> {
    return this.#database.prepare(uploadedFileQueries.delete)
      .get(artifactId, fileId) !== undefined;
  }

  async findFile(
    artifactId: string,
    fileId: string,
  ): Promise<StoredUploadedFile | null> {
    return uploadedFileFromRows(
      this.#database.prepare(uploadedFileQueries.find).all(artifactId, fileId),
    );
  }

  async findReservation(
    artifactId: string,
    fileId: string,
  ): Promise<UploadedFileReservation | null> {
    return reservationFromRows(
      this.#database.prepare(uploadedFileQueries.findReservation)
        .all(artifactId, fileId),
    );
  }

  async listFiles(
    artifactId: string,
    after: UploadedFilePosition | null,
    limit: number,
  ): Promise<readonly StoredUploadedFile[]> {
    return uploadedFilesFromRows(
      this.#database.prepare(uploadedFileQueries.list)
        .all(artifactId, ...listParameters(after, limit)),
    );
  }

  async reserveFile(command: ReserveUploadedFile): Promise<boolean> {
    this.#database.exec("BEGIN IMMEDIATE;");
    try {
      let reserved: object | undefined;
      for (const [sql, parameters] of reservationStatements(command)) {
        reserved = this.#database.prepare(sql).get(...parameters);
      }
      this.#database.exec("COMMIT;");
      return reserved !== undefined;
    } catch (cause) {
      this.#database.exec("ROLLBACK;");
      throw fileQuotaFailure(cause, command.limits) ?? cause;
    }
  }
}
