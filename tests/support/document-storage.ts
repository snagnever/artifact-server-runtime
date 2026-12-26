import {mkdtemp, rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import path from "node:path";
import {DatabaseSync, type SQLOutputValue} from "node:sqlite";

import type {ApplicationAdapters} from "../../src/local/create-local-application-layer.js";
import {SqliteArtifactLibraryStorage} from "../../src/storage/sqlite-artifact-library-repository.js";
import {SqliteArtifactDataRepository} from "../../src/storage/sqlite-artifact-data-repository.js";
import {SqliteArtifactRepository} from "../../src/storage/sqlite-artifact-repository.js";
import {SqlitePagePresenceRepository} from "../../src/storage/sqlite-page-presence-repository.js";
import {SqliteUploadedFileRepository} from "../../src/storage/sqlite-uploaded-file-repository.js";
import {SqliteIdentityRepository} from "../../src/storage/sqlite-identity-repository.js";

/** The installation that owns the artifacts of the document tests. */
export const documentInstallationId = "document-installation";

/** The adapters of one server process. */
export interface DocumentStorageConnection extends
  Pick<ApplicationAdapters, "documents" | "files" | "identityRepository" | "library" | "presence">
{
  readonly repository: ApplicationAdapters["repository"] &
    ApplicationAdapters["dispatches"];
  readonly close: () => Promise<void>;
}

/** One stored row as the database returns it. */
export type StoredRow = Readonly<Record<string, SQLOutputValue>>;

/** One database that several server processes can use. */
export interface DocumentStorage {
  /** Delete everything that belongs to this storage. */
  close(): Promise<void>;
  /** Open the adapters that one server process owns. */
  connect(): Promise<DocumentStorageConnection>;
  /** Change stored rows without the application. */
  execute(sql: string): Promise<void>;
  /** Read stored rows without the application. */
  rows(sql: string): Promise<readonly StoredRow[]>;
}

/** Create an empty SQLite database in a temporary directory. */
export async function openSqliteDocumentStorage(): Promise<DocumentStorage> {
  const directory = await mkdtemp(path.join(tmpdir(), "document-storage-"));
  const databasePath = path.join(directory, "artifact-server.db");
  return {
    close: () => rm(directory, {force: true, recursive: true}),
    connect: async () => {
      const repository = new SqliteArtifactRepository(
        databasePath,
        documentInstallationId,
      );
      const documents = new SqliteArtifactDataRepository(databasePath);
      const library = new SqliteArtifactLibraryStorage(databasePath);
      const files = new SqliteUploadedFileRepository(databasePath);
      const presence = new SqlitePagePresenceRepository(databasePath);
      const identityRepository = new SqliteIdentityRepository(databasePath);
      return {
        close: async () => {
          documents.close();
          library.close();
          files.close();
          presence.close();
          identityRepository.close();
          repository.close();
        },
        documents,
        files,
        identityRepository,
        library: library.repository,
        presence,
        repository,
      };
    },
    execute: async (sql) => {
      const database = new DatabaseSync(databasePath);
      try {
        database.exec(sql);
      } finally {
        database.close();
      }
    },
    rows: async (sql) => {
      const database = new DatabaseSync(databasePath, {readOnly: true});
      try {
        return database.prepare(sql).all();
      } finally {
        database.close();
      }
    },
  };
}
