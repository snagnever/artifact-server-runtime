import {mkdtemp, rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import path from "node:path";
import {DatabaseSync} from "node:sqlite";

import {afterEach, beforeEach, describe, expect, test} from "vitest";

import {defaultDocumentLimits} from "../../src/core/artifact-data.js";
import type {HashedRuntimeDeclaration} from "../../src/core/artifact-runtime.js";
import {defaultProjectId} from "../../src/core/model.js";
import type {PutArtifactDocument} from "../../src/core/ports.js";
import {createManifest} from "../../src/manifest/create-manifest.js";
import {SqliteArtifactDataRepository} from "../../src/storage/sqlite-artifact-data-repository.js";
import {SqliteArtifactLibraryStorage} from "../../src/storage/sqlite-artifact-library-repository.js";
import {SqliteArtifactRepository} from "../../src/storage/sqlite-artifact-repository.js";

const projectId = defaultProjectId;
const createdAt = "2026-12-26T00:00:00.000Z";
const runtime: HashedRuntimeDeclaration = {
  declaration: {
    data: {collections: {votes: {read: "member", write: "author"}}, personal: true},
    version: 1,
  },
  declarationHash: "a".repeat(64),
};
const noRuntime = {artifactId: "art_runtime", declaration: null, declarationHash: null};

describe("artifact runtime persistence", () => {
  let directory: string;
  let databasePath: string;
  let repository: SqliteArtifactRepository;

  beforeEach(async () => {
    directory = await mkdtemp(path.join(tmpdir(), "artifact-runtime-"));
    databasePath = path.join(directory, "artifact-server.db");
    repository = new SqliteArtifactRepository(databasePath);
    const manifest = createManifest({
      entryPath: "index.html",
      files: [{mediaType: "text/html", path: "index.html", sha256: "a".repeat(64), size: 1}],
      routingMode: "static",
    });
    await repository.createStagedUpload({
      createdAt,
      expiresAt: "2026-12-27T00:00:00.000Z",
      files: manifest.entries.map((entry) => ({entry, storageToken: "slot"})),
      grantDigest: null,
      id: "upl_runtime",
      manifest,
      principalId: "publisher",
      projectId,
    });
    await repository.markStagedFileUploaded(
      projectId,
      "upl_runtime",
      "publisher",
      "slot",
      createdAt,
    );
    await repository.commitNewArtifact({
      accessSetting: "account_required",
      artifactId: "art_runtime",
      authorizedByPrincipalId: null,
      contentToken: "content_runtime",
      createdAt,
      idempotencyKey: "publish_runtime",
      inputDigest: "publish_digest",
      manifest,
      name: "Runtime",
      principalId: "publisher",
      projectId,
      source: {
        kind: "staged_upload",
        principalId: "publisher",
        projectId,
        uploadId: "upl_runtime",
      },
      tags: [],
      versionId: "ver_runtime",
    });
  });

  afterEach(async () => {
    repository.close();
    await rm(directory, {force: true, recursive: true});
  });

  const action = (idempotencyKey: string) => ({
    artifactId: "art_runtime",
    authorizedByPrincipalId: null,
    createdAt,
    expectedCurrentVersionId: "ver_runtime",
    idempotencyKey,
    inputDigest: idempotencyKey,
    principalId: "publisher",
    projectId,
  });

  const write = (documentId: string): PutArtifactDocument => ({
    address: {
      area: {artifactId: "art_runtime", ownerPrincipalId: null, scope: "shared"},
      collection: "votes",
      documentId,
    },
    declarationHash: runtime.declarationHash,
    expectedRevision: null,
    limits: defaultDocumentLimits,
    principalId: "publisher",
    projectId,
    sizeBytes: 2,
    valueJson: "{}",
    visitorId: "vis_publisher",
    writeKey: null,
    writtenAt: createdAt,
  });

  test("a database without runtime tables upgrades and accepts a declaration", async () => {
    repository.close();
    const database = new DatabaseSync(databasePath);
    try {
      database.exec(`
        DROP TABLE artifact_document_batches;
        DROP TABLE artifact_document_write_counts;
        DROP TABLE artifact_presence;
        DROP TABLE artifact_page_events;
        DROP TABLE artifact_files;
        DROP TABLE artifact_documents;
        DROP TABLE artifact_collection_revisions;
        DROP TABLE artifact_visitors;
        DROP TABLE artifact_runtime_changes;
        DROP TABLE artifact_runtime;
        ALTER TABLE versions DROP COLUMN published_by_page;
        ALTER TABLE versions DROP COLUMN description;
        ALTER TABLE versions DROP COLUMN search_description;
        ALTER TABLE versions DROP COLUMN icon;
        ALTER TABLE artifacts DROP COLUMN chosen_icon;
        PRAGMA user_version = 15;
      `);
    } finally {database.close();}
    repository = new SqliteArtifactRepository(databasePath);
    expect(await repository.findRuntime(projectId, "art_runtime")).toEqual(noRuntime);
    expect((await repository.listArtifactVersions(projectId, "art_runtime"))
      .map(({publishedByPage}) => publishedByPage)).toEqual([false]);
    await repository.changeRuntime({...action("after_upgrade"), runtime});
    expect(await repository.findRuntime(projectId, "art_runtime"))
      .toEqual({artifactId: "art_runtime", ...runtime});
  });

  test("a declaration from a database without document tables accepts documents after the upgrade", async () => {
    await repository.changeRuntime({...action("before_upgrade"), runtime});
    repository.close();
    const database = new DatabaseSync(databasePath);
    try {
      database.exec(`
        DROP TABLE artifact_document_batches;
        DROP TABLE artifact_document_write_counts;
        DROP TABLE artifact_presence;
        DROP TABLE artifact_page_events;
        DROP TABLE artifact_files;
        DROP TABLE artifact_documents;
        DROP TABLE artifact_collection_revisions;
        DROP TABLE artifact_visitors;
        ALTER TABLE artifact_runtime DROP COLUMN maximum_file_bytes;
        ALTER TABLE artifact_runtime DROP COLUMN maximum_file_count;
        ALTER TABLE artifact_runtime DROP COLUMN file_bytes;
        ALTER TABLE artifact_runtime DROP COLUMN file_count;
        ALTER TABLE artifact_runtime DROP COLUMN maximum_document_bytes;
        ALTER TABLE artifact_runtime DROP COLUMN maximum_document_count;
        ALTER TABLE artifact_runtime DROP COLUMN document_bytes;
        ALTER TABLE artifact_runtime DROP COLUMN document_count;
        ALTER TABLE artifact_runtime DROP COLUMN last_revision;
        PRAGMA user_version = 16;
      `);
    } finally {database.close();}
    repository = new SqliteArtifactRepository(databasePath);
    expect(await repository.findRuntime(projectId, "art_runtime"))
      .toEqual({artifactId: "art_runtime", ...runtime});
    const documents = new SqliteArtifactDataRepository(databasePath);
    try {
      expect(await documents.putDocument(write("first"))).toBe(1);
      expect(await documents.findDocumentUsage("art_runtime"))
        .toEqual({documentBytes: 2, documentCount: 1});
    } finally {documents.close();}
  });

  test("a visitor from a database without consent columns keeps its ID and has not answered", async () => {
    await repository.changeRuntime({...action("before_upgrade"), runtime});
    const earlier = new SqliteArtifactDataRepository(databasePath);
    await earlier.putDocument(write("first"));
    earlier.close();
    repository.close();
    const database = new DatabaseSync(databasePath);
    try {
      database.exec(`
        ALTER TABLE artifact_visitors DROP COLUMN consent_answered_at;
        ALTER TABLE artifact_visitors DROP COLUMN consent_granted;
        ALTER TABLE artifact_visitors DROP COLUMN consent_declaration_hash;
        PRAGMA user_version = 17;
      `);
    } finally {database.close();}
    repository = new SqliteArtifactRepository(databasePath);
    const documents = new SqliteArtifactDataRepository(databasePath);
    try {
      expect(await documents.findConsent("art_runtime", "publisher")).toBeNull();
      const consent = {
        declarationHash: runtime.declarationHash,
        emailGranted: false,
        granted: true,
      };
      expect(await documents.recordConsent({
        ...consent,
        answeredAt: createdAt,
        artifactId: "art_runtime",
        principalId: "publisher",
        visitorId: "vis_new",
      })).toBe(true);
      expect(await documents.findConsent("art_runtime", "publisher"))
        .toEqual({...consent, visitorId: "vis_publisher"});
      expect(await documents.findDocument(write("first").address))
        .toMatchObject({document: {author: "vis_publisher"}});
    } finally {documents.close();}
  });

  test("RTM-013: an answer from a database without the email question stays valid and has no email answer", async () => {
    await repository.changeRuntime({...action("before_upgrade"), runtime});
    const answered = {
      answeredAt: createdAt,
      artifactId: "art_runtime",
      declarationHash: runtime.declarationHash,
      emailGranted: true,
      granted: true,
      principalId: "publisher",
      visitorId: "vis_publisher",
    };
    const earlier = new SqliteArtifactDataRepository(databasePath);
    await earlier.recordConsent(answered);
    earlier.close();
    repository.close();
    const database = new DatabaseSync(databasePath);
    try {
      database.exec(`
        DROP TABLE artifact_document_batches;
        DROP TABLE artifact_document_write_counts;
        ALTER TABLE artifact_visitors DROP COLUMN consent_email;
        PRAGMA user_version = 19;
      `);
    } finally {database.close();}
    repository = new SqliteArtifactRepository(databasePath);
    const documents = new SqliteArtifactDataRepository(databasePath);
    try {
      expect(await documents.findConsent("art_runtime", "publisher")).toEqual({
        declarationHash: runtime.declarationHash,
        emailGranted: false,
        granted: true,
        visitorId: "vis_publisher",
      });
    } finally {documents.close();}
  });

  test("RTM-005: a document from a database without a last write key keeps its value and accepts a key", async () => {
    await repository.changeRuntime({...action("before_upgrade"), runtime});
    const earlier = new SqliteArtifactDataRepository(databasePath);
    await earlier.putDocument(write("first"));
    const before = await earlier.findDocument(write("first").address);
    earlier.close();
    repository.close();
    const database = new DatabaseSync(databasePath);
    try {
      database.exec(`
        ALTER TABLE artifact_documents DROP COLUMN last_write_digest;
        ALTER TABLE artifact_documents DROP COLUMN last_write_key;
        DROP TABLE artifact_document_batches;
        DROP TABLE artifact_document_write_counts;
        PRAGMA user_version = 18;
      `);
    } finally {database.close();}
    repository = new SqliteArtifactRepository(databasePath);
    const documents = new SqliteArtifactDataRepository(databasePath);
    try {
      expect(before).toMatchObject({document: {revision: 1}, lastWriteKey: null});
      expect(await documents.findDocument(write("first").address)).toEqual(before);
      const writeKey = {idempotencyKey: "after-upgrade", inputDigest: "digest"};
      await documents.putDocument({...write("first"), expectedRevision: 1, writeKey});
      expect(await documents.findDocument(write("first").address))
        .toMatchObject({document: {revision: 2}, lastWriteKey: writeKey});
      // The same upgrade creates the receipts of batches.
      expect(await documents.findDocumentBatch("art_runtime", "publisher", "key"))
        .toBeNull();
    } finally {documents.close();}
  });

  test("AGT-006: a database from before the library keeps its artifact and accepts a folder and a pin", async () => {
    repository.close();
    const database = new DatabaseSync(databasePath);
    try {
      database.exec(`
        DROP TABLE artifact_pins;
        DROP TABLE artifact_folder_actions;
        DROP TABLE artifact_folder_items;
        DROP TABLE artifact_folders;
        PRAGMA user_version = 21;
      `);
    } finally {database.close();}
    repository = new SqliteArtifactRepository(databasePath);
    const library = new SqliteArtifactLibraryStorage(databasePath);
    const artifactId = "art_runtime";
    const folder = {createdAt, id: "fld_upgrade", name: "Upgrade", projectId};
    try {
      const author = {
        authorizedByPrincipalId: null,
        changedAt: createdAt,
        principalId: "publisher",
      };
      expect(await library.repository.createFolder({
        author,
        folder,
        maximumFolders: 1,
        nameKey: "upgrade",
      })).toEqual({folder, kind: "saved"});
      expect(await library.repository.moveArtifact({
        artifactId,
        author,
        folderId: folder.id,
        projectId,
      })).toBe(true);
      expect(await library.repository.findPlacement(artifactId, "publisher"))
        .toEqual({folder, pinned: false});
    } finally {library.close();}
  });

  test("a write or deletion that another declaration allowed changes nothing", async () => {
    const documents = new SqliteArtifactDataRepository(databasePath);
    try {
      await repository.changeRuntime({...action("declared"), runtime});
      expect(await documents.putDocument(write("first"))).toBe(1);
      const next = {...runtime, declarationHash: "b".repeat(64)};
      await repository.changeRuntime({...action("changed"), runtime: next});
      expect(await documents.putDocument(write("second"))).toBeNull();
      const deletion = {
        action: null,
        address: write("first").address,
        declarationHash: runtime.declarationHash,
        deletedAt: createdAt,
        expectedRevision: 1,
        projectId,
      };
      expect(await documents.deleteDocument(deletion)).toBe(false);
      expect(await documents.findDocumentUsage("art_runtime"))
        .toEqual({documentBytes: 2, documentCount: 1});
      expect(await documents.deleteDocument({
        ...deletion,
        declarationHash: next.declarationHash,
      })).toBe(true);
    } finally {documents.close();}
  });

  test("a limit below the current use refuses writes and allows reads and deletions", async () => {
    const documents = new SqliteArtifactDataRepository(databasePath);
    try {
      await repository.changeRuntime({...action("declared"), runtime});
      await documents.putDocument(write("first"));
      await documents.putDocument(write("second"));
      const lowered = {artifactBytes: 1, artifactDocuments: 1, installationBytes: 1};
      await expect(documents.putDocument({
        ...write("first"),
        expectedRevision: 1,
        limits: lowered,
      })).rejects.toMatchObject({_tag: "DataQuotaExceeded"});
      expect(await documents.findDocument(write("first").address))
        .toMatchObject({document: {revision: 1}});
      expect(await documents.deleteDocument({
        action: null,
        address: write("first").address,
        declarationHash: runtime.declarationHash,
        deletedAt: createdAt,
        expectedRevision: 1,
        projectId,
      })).toBe(true);
    } finally {documents.close();}
  });

  test("a failed change stores no declaration, retry result, or action", async () => {
    await expect(repository.changeRuntime({
      ...action("stale"),
      expectedCurrentVersionId: "ver_other",
      runtime,
    })).rejects.toMatchObject({_tag: "ArtifactMutationConflict"});
    expect(await repository.findRuntime(projectId, "art_runtime")).toEqual(noRuntime);
    // The refused key stored nothing, so a corrected request can use it.
    await expect(repository.changeRuntime({...action("stale"), runtime}))
      .resolves.toMatchObject({replayed: false});
  });

  test("deleting the artifact deletes its declaration and every stored retry result", async () => {
    await repository.changeRuntime({...action("declared"), runtime});
    await repository.deleteArtifact(action("deleted"));
    const database = new DatabaseSync(databasePath);
    try {
      expect(database.prepare(`
        SELECT (SELECT count(*) FROM artifact_runtime) AS runtimes,
          (SELECT count(*) FROM artifact_runtime_changes) AS changes
      `).get()).toEqual({changes: 0, runtimes: 0});
    } finally {database.close();}
  });
});
