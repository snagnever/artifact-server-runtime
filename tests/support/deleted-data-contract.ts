import {createHash} from "node:crypto";

import {afterEach, beforeEach, describe, expect, test, vi} from "vitest";

import {tablesWith} from "./stored-text.js";
import {
  ArtifactDataFixture,
  browserPerson,
  pollPage,
  TestClock,
} from "./artifact-data.js";
import type {DocumentStorage, DocumentStorageConnection} from "./document-storage.js";

const owner = browserPerson("deletion-owner");
const contractTimeoutMilliseconds = 60_000;
const start = "2026-12-01T10:00:00.000Z";
const beforeTheEnd = "2026-12-31T09:59:59.000Z";
const afterTheEnd = "2026-12-31T10:00:00.000Z";
const later = "2027-01-02T10:00:00.000Z";
const secondPage = "<!doctype html><title>Second</title>";
const generatorScript = "print('private')";

const fingerprint = (content: string) =>
  createHash("sha256").update(content).digest("hex");
const streamOf = (content: string) => new Blob([content]).stream();

const nothing = {artifacts: 0, failed: 0, files: 0};
/** Define the removal of deleted data that every database must follow. */
export function defineDeletedDataContract({name, openStorage}: {
  readonly name: string;
  readonly openStorage: () => Promise<DocumentStorage>;
}): void {
  describe(`deleted data on ${name}`, {timeout: contractTimeoutMilliseconds}, () => {
    const dialect = name === "Postgres" ? "postgres" : "sqlite";
    const [installationColumn, installationValue] = name === "Postgres"
      ? ["installation_id, ", `'${owner.installationId}', `]
      : ["", ""];
    let clock: TestClock;
    let connection: DocumentStorageConnection;
    let fixture: ArtifactDataFixture;

    beforeEach(async () => {
      clock = new TestClock(start);
      fixture = await ArtifactDataFixture.start(owner, {}, openStorage, clock);
      connection = await fixture.storage.connect();
    }, contractTimeoutMilliseconds);

    afterEach(async () => {
      await connection.close();
      await fixture.close();
    }, contractTimeoutMilliseconds);

    const isStored = (content: string) =>
      fixture.blobs.inspect(fingerprint(content)).then(() => true, () => false);
    const removals = () => connection.repository.deletedData;
    const claim = (claimedAt = later) =>
      removals().claimBlobs({claimedAt, limit: 10, staleBefore: start});

    /** Give the artifact records in the tables that people fill. */
    const fill = async () => {
      const {id: artifactId, projectId} = fixture.artifact;
      await fixture.declare(owner, {
        capabilities: {files: {read: "member", write: "author"}},
        data: {collections: {votes: {read: "member", write: "member"}}},
        version: 2,
      });
      await fixture.set(owner, "votes", "one", {choice: "blue"});
      expect(await fixture.files(owner, (files, target) => files.uploadFile({
        ...target,
        body: streamOf("Attachment"),
        mediaType: "text/plain",
        name: "one.txt",
      }))).toMatchObject({name: "one.txt"});
      const {currentVersionId: versionId} = await fixture.publishVersion(
        owner,
        fixture.artifact.currentVersionId,
        secondPage,
      );
      await connection.repository.createThread({
        anchor: null,
        artifactId,
        author: {
          authorizedByPrincipalId: null,
          displayName: owner.displayName,
          principalId: owner.id,
          principalKind: "human",
        },
        body: "A comment",
        createdAt: start,
        id: "cmt_deletion",
        idempotencyKey: "cmt_deletion",
        installationId: owner.installationId,
        path: null,
        projectId,
        versionId,
      });
      await fixture.blobs.put({
        body: streamOf(generatorScript),
        sha256: fingerprint(generatorScript),
        size: generatorScript.length,
      });
      expect(await connection.library.saveGenerator({
        artifactId,
        command: null,
        entryPath: "build.py",
        files: [{
          mediaType: "text/x-python",
          path: "build.py",
          savedBy: {name: owner.displayName, principalId: owner.id},
          sha256: fingerprint(generatorScript),
          size: generatorScript.length,
        }],
        projectId,
        savedAt: start,
        versionId,
        warnings: [],
      })).toBe(true);
      return versionId;
    };

    test("OPS-013-B: the server removes each record and each stored file 30 days after the deletion", async () => {
      const {id: artifactId, currentVersionId: firstVersionId} = fixture.artifact;
      const secondVersionId = await fill();
      const other = await fixture.sibling(owner);
      const contents = [secondPage, "Attachment", generatorScript];
      const texts = [artifactId, firstVersionId, secondVersionId];
      expect(await tablesWith(fixture.storage, dialect, texts)).toEqual(
        expect.arrayContaining(["artifact_documents", "artifacts", "comment_threads", "versions"]),
      );

      await fixture.deleteArtifact(owner, secondVersionId);
      clock.set(beforeTheEnd);
      expect((await fixture.cleanup()).deletedData.artifacts).toBe(0);
      expect(await isStored(secondPage)).toBe(true);
      expect(await tablesWith(fixture.storage, dialect, texts)).toContain("versions");

      clock.set(afterTheEnd);
      expect((await fixture.cleanup()).deletedData)
        .toMatchObject({artifacts: 1, failed: 0});
      expect(await tablesWith(fixture.storage, dialect, texts)).toEqual([]);
      expect(await Promise.all(contents.map(isStored))).toEqual([false, false, false]);

      // The other artifact has the same first page, so its file stays.
      expect(await isStored(pollPage)).toBe(true);
      expect(await tablesWith(fixture.storage, dialect, [other.artifact.id]))
        .toContain("artifacts");
      clock.set(later);
      expect((await fixture.cleanup()).deletedData).toEqual(nothing);
      expect(await fixture.rows("SELECT sha256 FROM blob_removals")).toEqual([]);
    });

    test("the storage usage counts equal files one time, and only the removal makes it smaller", async () => {
      const usage = () => connection.repository.storageUsage.readStorageUsage();
      const firstPage = pollPage.length;
      expect(await usage()).toMatchObject({bytes: firstPage, files: 1});
      const secondVersionId = await fill();
      await fixture.sibling(owner);
      const full = {
        bytes: firstPage + secondPage.length + "Attachment".length + generatorScript.length,
        files: 3,
      };
      expect(await usage()).toMatchObject(full);
      await fixture.deleteArtifact(owner, secondVersionId);
      // The deletion removes the attachment and the private generator at once.
      expect(await usage()).toMatchObject({
        bytes: firstPage + secondPage.length,
        files: 3,
      });
      clock.set(afterTheEnd);
      await fixture.cleanup();
      expect(await usage()).toEqual({bytes: firstPage, files: 1, stagedBytes: 0});
    });

    test("OPS-013-F: a stored file that a record names again stays, and a removed file can return", async () => {
      const {id: artifactId, currentVersionId} = fixture.artifact;
      await fixture.deleteArtifact(owner);
      await removals().removeArtifact(artifactId);
      expect(await fixture.rows("SELECT sha256, state FROM blob_removals"))
        .toEqual([{sha256: fingerprint(pollPage), state: "waiting"}]);

      const copy = await fixture.sibling(owner);
      expect((await claim()).fingerprints).toEqual([]);
      expect(await fixture.rows("SELECT sha256 FROM blob_removals")).toEqual([]);

      clock.set(later);
      await copy.deleteArtifact(owner);
      await removals().removeArtifact(copy.artifact.id);
      expect((await fixture.cleanup()).deletedData).toEqual({...nothing, files: 1});
      expect(await isStored(pollPage)).toBe(false);
      const returned = await fixture.sibling(owner);
      expect(returned.artifact.currentVersionId).not.toBe(currentVersionId);
      expect(await isStored(pollPage)).toBe(true);
      expect(await fixture.rows("SELECT sha256 FROM blob_removals")).toEqual([]);
    });

    test("a publication waits for a removal in progress", async () => {
      await fixture.deleteArtifact(owner);
      await removals().removeArtifact(fixture.artifact.id);
      const {claimId, fingerprints} = await claim();
      expect(fingerprints).toEqual([fingerprint(pollPage)]);
      expect(await removals().findBlobRemoval(fingerprint(pollPage)))
        .toEqual({claimId, finished: false});

      const publication = fixture.sibling(owner);
      await fixture.blobs.remove(fingerprint(pollPage));
      await removals().finishBlobRemoval(fingerprint(pollPage), claimId, later);
      await publication;
      expect(await isStored(pollPage)).toBe(true);
      expect(await removals().findBlobRemoval(fingerprint(pollPage))).toBeNull();
    });

    test.each([
      {moment: "before the server reads the page", removesBytes: true},
      {moment: "before the database has the record", removesBytes: false},
    ])("a publication stores its files again after a removal $moment", async ({removesBytes}) => {
      const {blobs} = fixture;
      const store = blobs.put.bind(blobs);
      const put = vi.spyOn(blobs, "put").mockImplementationOnce(async (write) => {
        const stored = await store(write);
        await fixture.execute(`INSERT INTO blob_removals
          (${installationColumn}sha256, state, claim_id, changed_at)
          VALUES (${installationValue}'${write.sha256}', 'removed', 'claim_other', '${later}')`);
        // Without this, the database is the only one that knows of the removal.
        if (removesBytes) await blobs.remove(write.sha256);
        return stored;
      });
      const published = await fixture.sibling(owner, secondPage);
      expect(put).toHaveBeenCalledTimes(2);
      expect(published.artifact.currentVersionId).toMatch(/^ver_/u);
      expect(await isStored(secondPage)).toBe(true);
      expect(await fixture.rows("SELECT sha256 FROM blob_removals")).toEqual([]);
    });

    test("another process ends the removal of a process that stopped, but not a removal in progress", async () => {
      await fixture.deleteArtifact(owner);
      await removals().removeArtifact(fixture.artifact.id);
      const stopped = await claim(later);
      expect(stopped.fingerprints).toHaveLength(1);
      expect((await claim(later)).fingerprints).toEqual([]);

      const next = await removals().claimBlobs({
        claimedAt: "2027-01-02T10:10:00.000Z",
        limit: 10,
        staleBefore: later,
      });
      expect(next.fingerprints).toEqual(stopped.fingerprints);
      // The first process has no claim now, so its confirmation changes nothing.
      await removals().finishBlobRemoval(fingerprint(pollPage), stopped.claimId, later);
      expect(await removals().findBlobRemoval(fingerprint(pollPage)))
        .toEqual({claimId: next.claimId, finished: false});
    });

    test("an artifact that a person deleted before the update waits from the update", async () => {
      await fixture.deleteArtifact(owner);
      await fixture.execute(`INSERT INTO installation_settings
        (${installationColumn}name, value, changed_at, changed_by_principal_id)
        VALUES (${installationValue}
          'deleted_data_removal_started_at', '2026-12-20T00:00:00.000Z',
          '2026-12-20T00:00:00.000Z', 'system')`);
      clock.set(afterTheEnd);
      expect((await fixture.cleanup()).deletedData.artifacts).toBe(0);
      clock.set("2027-01-19T00:00:00.000Z");
      expect((await fixture.cleanup()).deletedData.artifacts).toBe(1);
    });
  });
}
