import {describe, expect, test} from "vitest";

import {createManifest} from "../../src/manifest/create-manifest.js";
import {ArtifactDataFixture, browserPerson} from "./artifact-data.js";
import type {DocumentStorage} from "./document-storage.js";

const contractTimeoutMilliseconds = 60_000;
const owner = browserPerson("publication-owner");
const editor = browserPerson("publication-editor");

/** Define how every database records the versions that a page published. */
export function definePagePublicationContract({name, openStorage}: {
  readonly name: string;
  readonly openStorage: () => Promise<DocumentStorage>;
}): void {
  describe(`publication by a page on ${name}`, () => {
    test("RTM-019: only the version and the publish action of a page state that a page made the change", async () => {
      const fixture = await ArtifactDataFixture.start(owner, {}, openStorage);
      const connection = await fixture.storage.connect();
      try {
        const {id: artifactId, currentVersionId, projectId} = fixture.artifact;
        const {repository} = connection;
        const commit = (kind: "page" | "stored_files", expectedCurrentVersionId: string) =>
          repository.commitVersion({
            artifactId,
            authorizedByPrincipalId: null,
            contentToken: `content_${kind}`,
            createdAt: "2126-01-01T00:00:00.000Z",
            expectedCurrentVersionId,
            idempotencyKey: `publication-${kind}`,
            inputDigest: kind,
            manifest: createManifest({
              entryPath: "index.html",
              files: [{
                mediaType: "text/html",
                path: "index.html",
                sha256: "a".repeat(64),
                size: 1,
              }],
              routingMode: "static",
            }),
            principalId: editor.id,
            projectId,
            source: {kind},
            versionId: `ver_${kind}`,
          });

        const byPage = await commit("page", currentVersionId);
        expect(byPage.version).toMatchObject({
          number: 2,
          publishedByPage: true,
          publisherPrincipalId: editor.id,
        });
        expect((await commit("page", currentVersionId)).version).toEqual(byPage.version);
        const byAgent = await commit("stored_files", byPage.version.id);
        expect(byAgent.version.publishedByPage).toBe(false);
        await repository.restoreVersion({
          artifactId,
          authorizedByPrincipalId: null,
          createdAt: "2126-01-02T00:00:00.000Z",
          expectedCurrentVersionId: byAgent.version.id,
          idempotencyKey: "publication-restore",
          inputDigest: "restore",
          principalId: owner.id,
          projectId,
          versionId: byPage.version.id,
        });

        expect((await repository.listArtifactVersions(projectId, artifactId))
          .map(({number, publishedByPage}) => [number, publishedByPage]))
          .toEqual([[3, false], [2, true], [1, false]]);
        const {items} = await repository.listArtifactActions({
          artifactId,
          cursor: null,
          limit: 20,
          projectId,
        });
        expect(items.map(({action, byPage: fromPage, versionId}) => [action, versionId, fromPage]))
          .toEqual(expect.arrayContaining([
            ["publish", currentVersionId, false],
            ["publish", "ver_page", true],
            ["publish", "ver_stored_files", false],
            ["restore", "ver_page", false],
          ]));
      } finally {
        await connection.close();
        await fixture.close();
      }
    }, contractTimeoutMilliseconds);
  });
}
