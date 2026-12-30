import {randomUUID} from "node:crypto";

import {Effect, Redacted} from "effect";
import {SqlClient} from "effect/unstable/sql/SqlClient";

import {PostgresArtifactLibraryRepository} from "../../src/storage/postgres-artifact-library-repository.js";
import {PostgresArtifactDataRepository} from "../../src/storage/postgres-artifact-data-repository.js";
import {PostgresArtifactRepository} from "../../src/storage/postgres-artifact-repository.js";
import {PostgresDatabase} from "../../src/storage/postgres-database.js";
import {PostgresPagePresenceRepository} from "../../src/storage/postgres-page-presence-repository.js";
import {PostgresUploadedFileRepository} from "../../src/storage/postgres-uploaded-file-repository.js";
import {PostgresIdentityRepository} from "../../src/storage/postgres-identity-repository.js";
import {serverDatabaseUrl} from "./postgres-service-role.js";
import {
  documentInstallationId,
  type DocumentStorage,
  type StoredRow,
} from "./document-storage.js";

/** Create one new database on the test server and apply every migration. */
export async function createPostgresDocumentStorage(
  serverUrl: string,
): Promise<DocumentStorage & {readonly databaseUrl: string}> {
  const name = `artifactserver_documents_${randomUUID().replaceAll("-", "")}`;
  await onServer(serverUrl, `CREATE DATABASE ${name}`);
  const url = new URL(serverUrl);
  url.pathname = `/${name}`;
  const migrated = await PostgresDatabase.open({
    maxConnections: 1,
    url: Redacted.make(url.href),
  }, "apply");
  await migrated.close();
  return {
    ...attachPostgresDocumentStorage(url.href),
    close: async () => {
      await onServer(serverUrl, `DROP DATABASE ${name} WITH (FORCE)`);
    },
    databaseUrl: url.href,
  };
}

/** Use a migrated database that another process created. It stays on close. */
export function attachPostgresDocumentStorage(databaseUrl: string): DocumentStorage {
  return {
    close: async () => undefined,
    connect: async () => {
      const pool = await PostgresDatabase.open({
        maxConnections: 10,
        url: Redacted.make(await serverDatabaseUrl(databaseUrl)),
      }, "validate");
      const database = await pool.forInstallation(documentInstallationId);
      return {
        close: () => pool.close(),
        documents: new PostgresArtifactDataRepository(
          database,
          documentInstallationId,
        ),
        files: new PostgresUploadedFileRepository(
          database,
          documentInstallationId,
        ),
        identityRepository: new PostgresIdentityRepository(
          database,
          documentInstallationId,
        ),
        library: new PostgresArtifactLibraryRepository(
          database,
          documentInstallationId,
        ),
        presence: new PostgresPagePresenceRepository(
          database,
          documentInstallationId,
        ),
        repository: await PostgresArtifactRepository.open(
          database,
          documentInstallationId,
        ),
      };
    },
    execute: async (sql) => {
      await onServer(databaseUrl, sql);
    },
    rows: async (sql) => onServer(databaseUrl, sql),
  };
}

async function onServer(
  serverUrl: string,
  statement: string,
): Promise<readonly StoredRow[]> {
  const database = await PostgresDatabase.inspect({
    maxConnections: 1,
    url: Redacted.make(serverUrl),
  });
  try {
    return await database.run(Effect.gen(function*() {
      const sql = yield* SqlClient;
      return yield* sql.unsafe<StoredRow>(statement);
    }));
  } finally {
    await database.close();
  }
}
