import {afterEach, beforeEach, describe, expect, test} from "vitest";

import type {FolderNameOutcome} from "../../src/core/artifact-library.js";
import {artifactActionKinds} from "../../src/core/model.js";
import {ArtifactDataFixture, browserPerson} from "./artifact-data.js";
import type {
  DocumentStorage,
  DocumentStorageConnection,
} from "./document-storage.js";

const owner = browserPerson("library-owner");
const reader = browserPerson("library-reader");
const now = "2026-12-26T12:00:00.000Z";
const author = {
  authorizedByPrincipalId: null,
  changedAt: now,
  principalId: owner.id,
};
const everything = {kind: "all"} as const;

const savedId = (outcome: FolderNameOutcome): string => {
  if (outcome.kind !== "saved") throw new Error(`The outcome is ${outcome.kind}.`);
  return outcome.folder.id;
};

/** Define the storage behavior of folders and pins for one database. */
export function defineArtifactLibraryContract({name, openStorage}: {
  readonly name: string;
  readonly openStorage: () => Promise<DocumentStorage>;
}): void {
  describe(`AGT-006: folders and pins on ${name}`, {timeout: 60_000}, () => {
    let fixture: ArtifactDataFixture;
    let connections: readonly [DocumentStorageConnection, DocumentStorageConnection];
    let projectId: string;
    let artifactId: string;

    beforeEach(async () => {
      fixture = await ArtifactDataFixture.start(owner, {}, openStorage);
      connections = [
        await fixture.storage.connect(),
        await fixture.storage.connect(),
      ];
      ({id: artifactId, projectId} = fixture.artifact);
    }, 60_000);

    afterEach(async () => {
      await Promise.all(connections.map((connection) => connection.close()));
      await fixture.close();
    });

    const create = (
      folderName: string,
      {connection = connections[0], maximumFolders = 500} = {},
    ) =>
      connection.library.createFolder({
        author,
        folder: {
          createdAt: now,
          id: `fld_${crypto.randomUUID()}`,
          name: folderName,
          projectId,
        },
        maximumFolders,
        nameKey: folderName.toLowerCase(),
      });

    const move = (folderId: string | null) =>
      connections[0].library.moveArtifact({artifactId, author, folderId, projectId});

    const pin = (pinned: boolean, maximumPins = 100) =>
      connections[0].library.setPin({
        artifactId,
        maximumPins,
        pinned,
        pinnedAt: now,
        principalId: reader.id,
        projectId,
        restrictedScope: everything,
      });

    const list = async (filter: {
      readonly folderId?: string;
      readonly pinned?: boolean;
      readonly readerPrincipalId?: string;
    }) =>
      (await connections[0].repository.listArtifacts({
        comments: "all",
        cursor: null,
        folderId: filter.folderId ?? null,
        limit: 10,
        pinned: filter.pinned ?? null,
        projectId,
        readerPrincipalId: filter.readerPrincipalId ?? reader.id,
        restrictedScope: everything,
        sort: "newest",
        tags: [],
      })).items.map(({folderId, id, pinned}) => ({folderId, id, pinned}));

    test("a folder name is unique, and each change has one action", async () => {
      const {library} = connections[0];
      const reports = savedId(await create("Reports"));
      expect(await create("reports")).toMatchObject({
        folder: {id: reports, name: "Reports"},
        kind: "name_taken",
      });
      const drafts = savedId(await create("Drafts"));
      const rename = (folderId: string, folderName: string) =>
        library.renameFolder({
          author,
          folderId,
          name: folderName,
          nameKey: folderName.toLowerCase(),
          projectId,
        });
      expect(await rename(drafts, "REPORTS"))
        .toMatchObject({folder: {id: reports}, kind: "name_taken"});
      expect(await rename(drafts, "drafts")).toMatchObject({kind: "saved"});
      expect(await rename(drafts, "drafts")).toMatchObject({kind: "saved"});
      expect(await rename("fld_unknown", "Reports")).toEqual({kind: "not_found"});
      expect(await library.findFolder("prj_other", reports)).toBeNull();
      expect(await library.listFolders(projectId, everything)).toMatchObject([
        {artifactCount: 0, id: drafts, name: "drafts"},
        {artifactCount: 0, id: reports, name: "Reports"},
      ]);
      const remove = (folderId: string) =>
        library.deleteFolder({author, folderId, projectId});
      expect([await remove(drafts), await remove(drafts)]).toEqual([true, false]);
      const actions = await fixture.storage.rows(
        "SELECT action, folder_id, folder_name FROM artifact_folder_actions",
      );
      expect(actions.map((row) =>
        `${String(row["action"])} ${String(row["folder_name"])}`
      ).toSorted()).toEqual([
        "create Drafts",
        "create Reports",
        "delete drafts",
        "rename drafts",
      ]);
    });

    test("calls at the same time never exceed the folder limit or use a name twice", async () => {
      const outcomes = await Promise.all(Array.from({length: 12}, (_, index) =>
        create(`Folder ${index % 6}`, {
          connection: connections[index % 2 === 0 ? 0 : 1],
          maximumFolders: 4,
        })
      ));
      expect(outcomes.filter(({kind}) => kind === "saved")).toHaveLength(4);
      expect(await connections[0].library.listFolders(projectId, everything))
        .toHaveLength(4);
    });

    test("a move changes only the folder, and the deletion of a folder keeps the artifact", async () => {
      const {library} = connections[0];
      const [first, second] = [
        savedId(await create("First")),
        savedId(await create("Second")),
      ];
      expect([await move(first), await move(first), await move(second)])
        .toEqual([true, true, true]);
      expect(await move("fld_unknown")).toBe(false);
      expect(await library.findPlacement(artifactId, reader.id))
        .toMatchObject({folder: {id: second, name: "Second"}, pinned: false});
      expect(await list({folderId: first})).toEqual([]);
      expect(await list({folderId: second}))
        .toEqual([{folderId: second, id: artifactId, pinned: false}]);
      expect(await library.listFolders(projectId, everything))
        .toMatchObject([{artifactCount: 0}, {artifactCount: 1}]);

      expect(await library.deleteFolder({author, folderId: second, projectId})).toBe(true);
      expect(await list({})).toEqual([{folderId: null, id: artifactId, pinned: false}]);
      expect([await move(first), await move(null), await move(null)])
        .toEqual([true, true, true]);
      const {items} = await connections[0].repository.listArtifactActions({
        artifactId,
        cursor: null,
        limit: 50,
        projectId,
      });
      expect(items.filter(({action}) => action === artifactActionKinds.changeFolder))
        .toHaveLength(4);
    });

    test("a pin belongs to one person, has a limit, and leaves with the artifact", async () => {
      const {library} = connections[0];
      expect(await pin(true, 0)).toBe(false);
      // A repeated pin succeeds, also when the person has the maximum.
      expect([await pin(true, 1), await pin(true, 1)]).toEqual([true, true]);
      expect(await list({pinned: true})).toHaveLength(1);
      expect(await list({pinned: false})).toEqual([]);
      expect(await list({pinned: true, readerPrincipalId: owner.id})).toEqual([]);
      expect(await list({pinned: false, readerPrincipalId: owner.id}))
        .toEqual([{folderId: null, id: artifactId, pinned: false}]);
      expect(await pin(false)).toBe(true);
      expect(await library.findPlacement(artifactId, reader.id))
        .toEqual({folder: null, pinned: false});

      await pin(true);
      await move(savedId(await create("Last")));
      await fixture.deleteArtifact(owner);
      expect([
        ...await fixture.storage.rows("SELECT artifact_id FROM artifact_pins"),
        ...await fixture.storage.rows("SELECT artifact_id FROM artifact_folder_items"),
      ]).toEqual([]);
      expect(await pin(true)).toBe(false);
    });
  });
}
