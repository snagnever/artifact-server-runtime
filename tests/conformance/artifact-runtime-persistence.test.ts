import {mkdtemp, rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import path from "node:path";
import {DatabaseSync} from "node:sqlite";

import {afterEach, beforeEach, describe, expect, test} from "vitest";

import type {HashedRuntimeDeclaration} from "../../src/core/artifact-runtime.js";
import {defaultProjectId} from "../../src/core/model.js";
import {createManifest} from "../../src/manifest/create-manifest.js";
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

  test("a database without runtime tables upgrades and accepts a declaration", async () => {
    repository.close();
    const database = new DatabaseSync(databasePath);
    try {
      database.exec(`
        DROP TABLE artifact_runtime_changes;
        DROP TABLE artifact_runtime;
        PRAGMA user_version = 15;
      `);
    } finally {database.close();}
    repository = new SqliteArtifactRepository(databasePath);
    expect(await repository.findRuntime(projectId, "art_runtime")).toEqual(noRuntime);
    await repository.changeRuntime({...action("after_upgrade"), runtime});
    expect(await repository.findRuntime(projectId, "art_runtime"))
      .toEqual({artifactId: "art_runtime", ...runtime});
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
