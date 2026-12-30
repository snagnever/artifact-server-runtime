import {mkdtemp, rm, writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";

import {getPlatformProxy} from "wrangler";
import {expect, it} from "vitest";
import {z} from "zod";

import {
  ArtifactDataFixture,
  browserPerson,
} from "../../../tests/support/artifact-data.js";
import {defineDeletedDataContract} from
  "../../../tests/support/deleted-data-contract.js";
import {definePublicLinkBlockContract} from
  "../../../tests/support/public-link-block-contract.js";
import {defineCommentMentionContract} from
  "../../../tests/support/comment-mention-contract.js";
import {defineCommentWatchContract} from
  "../../../tests/support/comment-watch-contract.js";
import {defineProjectAccessContract} from
  "../../../tests/support/project-access-contract.js";
import {defineArtifactLibraryContract} from
  "../../../tests/support/artifact-library-contract.js";
import {defineArtifactDocumentContract} from
  "../../../tests/support/artifact-document-contract.js";
import {definePageMessageContract} from
  "../../../tests/support/page-message-contract.js";
import {definePagePresenceContract} from
  "../../../tests/support/page-presence-contract.js";
import {definePagePublicationContract} from
  "../../../tests/support/page-publication-contract.js";
import {definePageQuestionContract} from
  "../../../tests/support/page-question-contract.js";
import {defineUploadedFileContract} from
  "../../../tests/support/uploaded-file-contract.js";
import {
  documentInstallationId,
  type DocumentStorage,
  type StoredRow,
} from "../../../tests/support/document-storage.js";
import {createD1ArtifactLibraryRepository} from
  "../src/d1-artifact-library-repository.js";
import {createD1ArtifactDataRepository} from "../src/d1-artifact-data-repository.js";
import {createD1ArtifactRepository} from "../src/d1-artifact-repository.js";
import {createD1PagePresenceRepository} from "../src/d1-page-presence-repository.js";
import {createD1UploadedFileRepository} from "../src/d1-uploaded-file-repository.js";
import {createD1IdentityRepository} from "../src/d1-identity-repository.js";
import {migrateD1} from "../src/d1-migrations.js";
import {readStateDigest, temporaryTables} from "../src/recovery-state.js";

const databaseBinding = "ARTIFACT_SERVER_D1_DATABASE";

interface D1DocumentStorage extends DocumentStorage {
  readonly database: D1Database;
}

/** Open one local D1 database of the Workers runtime, without a Worker. */
async function openD1DocumentStorage(): Promise<D1DocumentStorage> {
  const directory = await mkdtemp(join(tmpdir(), "document-d1-"));
  const configPath = join(directory, "wrangler.json");
  await writeFile(configPath, JSON.stringify({
    compatibility_date: "2026-08-15",
    d1_databases: [{
      binding: databaseBinding,
      database_id: "artifact-documents",
      database_name: "artifact-documents",
    }],
    name: "artifact-documents",
  }));
  const platform = await getPlatformProxy<{[databaseBinding]: D1Database}>({
    configPath,
    persist: {path: join(directory, "state")},
  });
  const database = platform.env[databaseBinding];
  await migrateD1(database, documentInstallationId);
  return {
    close: async () => {
      await platform.dispose();
      await rm(directory, {force: true, recursive: true});
    },
    connect: async () => ({
      close: async () => undefined,
      documents: createD1ArtifactDataRepository(database),
      files: createD1UploadedFileRepository(database),
      identityRepository: createD1IdentityRepository(database),
      presence: createD1PagePresenceRepository(database),
      library: createD1ArtifactLibraryRepository(database),
      repository: createD1ArtifactRepository(database, documentInstallationId),
    }),
    database,
    execute: async (sql) => {
      await database.prepare(sql).run();
    },
    rows: async (sql) => (await database.prepare(sql).all<StoredRow>()).results,
  };
}

defineArtifactDocumentContract({
  name: "Cloudflare D1",
  openStorage: openD1DocumentStorage,
});

defineArtifactLibraryContract({
  name: "Cloudflare D1",
  openStorage: openD1DocumentStorage,
});

defineUploadedFileContract({
  name: "Cloudflare D1",
  openStorage: openD1DocumentStorage,
});

defineDeletedDataContract({
  name: "Cloudflare D1",
  openStorage: openD1DocumentStorage,
});

defineProjectAccessContract({
  name: "Cloudflare D1",
  openStorage: openD1DocumentStorage,
});

definePageMessageContract({
  name: "Cloudflare D1",
  openStorage: openD1DocumentStorage,
});

definePagePresenceContract({
  name: "Cloudflare D1",
  openStorage: openD1DocumentStorage,
});

definePagePublicationContract({
  name: "Cloudflare D1",
  openStorage: openD1DocumentStorage,
});

definePageQuestionContract({
  name: "Cloudflare D1",
  openStorage: openD1DocumentStorage,
});

defineCommentWatchContract({
  name: "Cloudflare D1",
  openStorage: openD1DocumentStorage,
});

definePublicLinkBlockContract({
  name: "Cloudflare D1",
  openStorage: openD1DocumentStorage,
});

defineCommentMentionContract({
  name: "Cloudflare D1",
  openStorage: openD1DocumentStorage,
});

it("RTM-003: the recovery digest covers every D1 table and every stored document", async () => {
  const storage = await openD1DocumentStorage();
  const owner = browserPerson("recovery-owner");
  const fixture = await ArtifactDataFixture.start(owner, {}, async () => storage);
  try {
    await fixture.declare(owner, {
      data: {collections: {notes: {read: "member", write: "member"}}},
      version: 1,
    });
    const ids = Array.from({length: 85}, (_, index) => `note-${index}`);
    await Promise.all(ids.map((id) => fixture.set(owner, "notes", id, {id})));

    const before = await readStateDigest(storage.database);
    expect(before.tableRows).toMatchObject({
      artifact_documents: 85,
      artifact_runtime: 1,
      artifact_runtime_changes: 1,
      artifact_visitors: 1,
    });
    const tables = z.array(z.object({name: z.string()})).parse(await storage.rows(`
      SELECT name FROM sqlite_schema
      WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%'
    `));
    expect(Object.keys(before.tableRows).toSorted())
      .toEqual(
        tables.map(({name}) => name)
          .filter((name) => !temporaryTables.includes(name)).toSorted(),
      );

    expect(await readStateDigest(storage.database)).toEqual(before);
    await storage.execute(`
      UPDATE artifact_documents SET value_json = '{"id":"changed"}'
      WHERE document_id = 'note-84'
    `);
    const after = await readStateDigest(storage.database);
    expect(after.tableRows).toEqual(before.tableRows);
    expect(after.digest).not.toBe(before.digest);
  } finally {
    await fixture.close();
  }
}, 60_000);

it("RTM-003: a D1 database from before the document tables keeps its declaration and actions, and accepts documents", async () => {
  const storage = await openD1DocumentStorage();
  const owner = browserPerson("upgrade-owner");
  const reader = browserPerson("upgrade-reader");
  const fixture = await ArtifactDataFixture.start(owner, {}, async () => storage);
  try {
    await fixture.declare(owner, {
      data: {collections: {notes: {read: "member", write: "member"}}},
      version: 1,
    });
    const readActions = () => storage.rows("SELECT * FROM actions ORDER BY id");
    const actions = await readActions();
    expect(actions).toHaveLength(2);
    const [table] = z.array(z.object({sql: z.string()})).parse(await storage.rows(
      "SELECT sql FROM sqlite_schema WHERE type = 'table' AND name = 'actions'",
    ));
    const olderActions = table?.sql
      .replace(/^CREATE TABLE "?actions"?/u, "CREATE TABLE actions_older")
      .replace("'delete_runtime_document', ", "") ?? "";
    expect(olderActions).toMatch(/^CREATE TABLE actions_older/u);
    expect(olderActions).not.toContain("delete_runtime_document");
    await storage.database.batch([
      "ALTER TABLE versions DROP COLUMN published_by_page",
      "DROP TABLE artifact_files",
      "DROP TABLE artifact_documents",
      "DROP TABLE artifact_visitors",
      "ALTER TABLE artifact_runtime DROP COLUMN maximum_file_bytes",
      "ALTER TABLE artifact_runtime DROP COLUMN maximum_file_count",
      "ALTER TABLE artifact_runtime DROP COLUMN file_bytes",
      "ALTER TABLE artifact_runtime DROP COLUMN file_count",
      "ALTER TABLE artifact_runtime DROP COLUMN maximum_document_bytes",
      "ALTER TABLE artifact_runtime DROP COLUMN maximum_document_count",
      "ALTER TABLE artifact_runtime DROP COLUMN document_bytes",
      "ALTER TABLE artifact_runtime DROP COLUMN document_count",
      "ALTER TABLE artifact_runtime DROP COLUMN last_revision",
      olderActions,
      "INSERT INTO actions_older SELECT * FROM actions",
      "DROP TABLE actions",
      "ALTER TABLE actions_older RENAME TO actions",
      "UPDATE artifact_server_schema SET version = 13 WHERE component = 'runtime'",
    ].map((statement) => storage.database.prepare(statement)));

    await migrateD1(storage.database, documentInstallationId);
    // A second start on the current schema changes nothing.
    await migrateD1(storage.database, documentInstallationId);
    expect(await readActions()).toEqual(actions);
    expect(await fixture.set(reader, "notes", "first", {})).toMatchObject({revision: 1});
    expect(await fixture.delete(owner, "notes", "first")).toEqual({existed: true});
    expect(await readActions()).toHaveLength(3);
    expect(await fixture.usage(owner)).toMatchObject({documentBytes: 0, documentCount: 0});
  } finally {
    await fixture.close();
  }
}, 60_000);

it("RTM-004: a visitor of a D1 database from before the consent columns keeps its ID and has not answered", async () => {
  const storage = await openD1DocumentStorage();
  const owner = browserPerson("consent-owner");
  const fixture = await ArtifactDataFixture.start(owner, {}, async () => storage);
  try {
    await fixture.declare(owner, {
      data: {collections: {notes: {read: "member", write: "member"}}},
      version: 1,
    });
    await fixture.set(owner, "notes", "first", {});
    const visitors = () => storage.rows("SELECT visitor_id FROM artifact_visitors");
    const before = await visitors();
    expect(before).toHaveLength(1);
    await storage.database.batch([
      "ALTER TABLE artifact_visitors DROP COLUMN consent_answered_at",
      "ALTER TABLE artifact_visitors DROP COLUMN consent_granted",
      "ALTER TABLE artifact_visitors DROP COLUMN consent_declaration_hash",
      "UPDATE artifact_server_schema SET version = 14 WHERE component = 'runtime'",
    ].map((statement) => storage.database.prepare(statement)));

    await migrateD1(storage.database, documentInstallationId);
    expect(await fixture.consent(owner)).toBe("required");
    expect(await fixture.answer(owner, true)).toMatchObject({consent: "granted"});
    expect(await fixture.set(owner, "notes", "second", {})).toMatchObject({revision: 2});
    expect(await visitors()).toEqual(before);
  } finally {
    await fixture.close();
  }
}, 60_000);

it("RTM-005: a document of a D1 database from before the last write key keeps its value and accepts a key", async () => {
  const storage = await openD1DocumentStorage();
  const owner = browserPerson("write-key-owner");
  const fixture = await ArtifactDataFixture.start(owner, {}, async () => storage);
  try {
    await fixture.declare(owner, {
      data: {collections: {notes: {read: "member", write: "member"}}},
      version: 1,
    });
    await fixture.set(owner, "notes", "first", {n: 1});
    const before = await fixture.get(owner, "notes", "first");
    await storage.database.batch([
      "ALTER TABLE artifact_documents DROP COLUMN last_write_digest",
      "ALTER TABLE artifact_documents DROP COLUMN last_write_key",
      "DROP TABLE artifact_document_batches",
      "DROP TABLE artifact_document_write_counts",
      "DROP TRIGGER artifact_documents_revision_insert",
      "DROP TRIGGER artifact_documents_revision_update",
      "DROP TRIGGER artifact_documents_revision_delete",
      "DROP TABLE artifact_collection_revisions",
      "ALTER TABLE artifact_visitors DROP COLUMN consent_email",
      "UPDATE artifact_server_schema SET version = 15 WHERE component = 'runtime'",
    ].map((statement) => storage.database.prepare(statement)));

    await migrateD1(storage.database, documentInstallationId);
    expect(await fixture.get(owner, "notes", "first")).toEqual(before);
    // The answer from before the email question stays valid.
    expect(await fixture.consent(owner)).toBe("granted");
    const keyed = {expectedRevision: 1, idempotencyKey: "after-the-upgrade"};
    expect(await fixture.set(owner, "notes", "first", {n: 2}, keyed))
      .toMatchObject({replayed: false, revision: 2});
    expect(await fixture.set(owner, "notes", "first", {n: 2}, keyed))
      .toMatchObject({replayed: true, revision: 2});
    // The same upgrade creates the receipts of batches.
    expect(await fixture.batch(owner, "after-the-upgrade", [{
      collection: "notes",
      documentId: "first",
      expectedRevision: 2,
      op: "delete",
      scope: "shared",
    }])).toMatchObject({replayed: false});
  } finally {
    await fixture.close();
  }
}, 60_000);
