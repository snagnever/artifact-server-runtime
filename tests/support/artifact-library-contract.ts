import {Effect} from "effect";
import {afterEach, beforeEach, describe, expect, test} from "vitest";

import {parseManifest} from "../../src/application/parse-manifest.js";
import type {FolderNameOutcome} from "../../src/core/artifact-library.js";
import type {HashedRuntimeDeclaration} from "../../src/core/artifact-runtime.js";
import type {RestrictedArtifactScope} from "../../src/core/ports.js";
import type {GeneratorContent} from "../../src/core/generator.js";
import type {PageError} from "../../src/core/page-report.js";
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
  describe(`AGT-006: folders, pins, and templates on ${name}`, {timeout: 60_000}, () => {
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

    test("AGT-007: a template keeps its mark, has a limit, and gives a new artifact its declaration", async () => {
      const {library, repository} = connections[0];
      const mark = (description: string | null, maximumTemplates = 1) =>
        library.setTemplate({
          artifactId,
          author,
          description,
          maximumTemplates,
          projectId,
        });
      expect(await mark("A start", 0)).toBe(false);
      expect([await mark("A start"), await mark("A start"), await mark("A better start")])
        .toEqual([true, true, true]);
      expect(await library.findTemplate(artifactId)).toBe("A better start");
      const {currentVersionId, name: templateName} = fixture.artifact;
      expect(await library.listTemplates(projectId, everything)).toEqual([{
        artifactId,
        currentVersionId,
        description: "A better start",
        name: templateName,
        projectId,
      }]);
      expect(await library.listTemplates("prj_other", everything)).toEqual([]);

      const runtime: HashedRuntimeDeclaration = {
        declaration: {data: {collections: {}, personal: true}, version: 1},
        declarationHash: "b".repeat(64),
      };
      const manifest = await Effect.runPromise(parseManifest({
        entryPath: "index.html",
        files: [{
          mediaType: "text/html",
          path: "index.html",
          sha256: "c".repeat(64),
          size: 1,
        }],
        routingMode: "static",
      }));
      const id = "art_from_template";
      const commit = {
        accessSetting: "account_required",
        artifactId: id,
        authorizedByPrincipalId: null,
        contentToken: "content-from-template",
        createdAt: now,
        description: "Gründe für 100% Ökostrom",
        icon: "leaf",
        idempotencyKey: "create-from-template",
        inputDigest: "digest",
        manifest,
        name: "From a template",
        principalId: owner.id,
        projectId,
        runtime,
        source: {kind: "stored_files"},
        tags: [],
        template: {artifactId, versionId: currentVersionId},
        versionId: "ver_from_template",
      } as const;
      expect(await repository.commitNewArtifact(commit)).toMatchObject({replayed: false});
      expect(await repository.commitNewArtifact(commit)).toMatchObject({replayed: true});
      const search = async (text: string) =>
        (await repository.listArtifacts({
          comments: "all",
          cursor: null,
          folderId: null,
          limit: 10,
          pinned: null,
          projectId,
          readerPrincipalId: reader.id,
          restrictedScope: everything,
          search: text,
          sort: "newest",
          tags: [],
        })).items.map(({description, icon, id: found}) => ({description, icon, id: found}));
      expect(await search("100% ökostrom")).toEqual([{description: commit.description, icon: {kind: "name", name: "leaf"}, id}]);
      const iconOf = async (found: string) =>
        (await search("from a template")).find((item) => item.id === found)?.icon ?? null;
      const drawing = {
        kind: "drawing",
        marks: [{attributes: {cx: "12", cy: "12", r: "9"}, element: "circle"}],
      } as const;
      await library.setIcon({artifactId: id, icon: drawing, projectId: "prj_other"});
      expect(await iconOf(id)).toEqual({kind: "name", name: "leaf"});
      await library.setIcon({artifactId: id, icon: drawing, projectId});
      expect(await iconOf(id)).toEqual(drawing);
      const next = {
        artifactId: id,
        authorizedByPrincipalId: null,
        createdAt: now,
        icon: "leaf",
        inputDigest: "digest",
        manifest,
        principalId: owner.id,
        projectId,
        source: {kind: "stored_files"},
      } as const;
      await repository.commitVersion({
        ...next,
        contentToken: "content-that-keeps-the-icon",
        expectedCurrentVersionId: "ver_from_template",
        idempotencyKey: "version-that-keeps-the-icon",
        versionId: "ver_keeps_icon",
      });
      expect(await iconOf(id)).toEqual(drawing);
      const chosenIcon = {kind: "name", name: "plane"} as const;
      await repository.commitVersion({
        ...next,
        chosenIcon,
        contentToken: "content-with-an-icon",
        expectedCurrentVersionId: "ver_keeps_icon",
        idempotencyKey: "version-with-an-icon",
        versionId: "ver_with_icon",
      });
      expect(await iconOf(id)).toEqual(chosenIcon);
      await library.setIcon({artifactId: id, icon: null, projectId});
      expect(await iconOf(id)).toEqual({kind: "name", name: "leaf"});
      expect(await search("Ökostrom")).toEqual([]);
      const renamed = {artifactId: id, name: "Ökostrom Bericht", searchName: "ökostrom bericht"};
      await library.renameArtifact({...renamed, projectId: "prj_other"});
      expect(await search("ökostrom bericht")).toEqual([]);
      await library.renameArtifact({...renamed, projectId});
      expect(await search("ökostrom bericht")).toHaveLength(1);
      expect((await repository.findArtifact(projectId, id))?.name).toBe(renamed.name);
      await library.renameArtifact({
        artifactId: id, name: commit.name, projectId, searchName: "from a template",
      });
      expect(await search("from a template")).toHaveLength(1);
      expect(await repository.findRuntime(projectId, id))
        .toEqual({artifactId: id, ...runtime});
      const origin = {artifactId, projectId, versionId: currentVersionId};
      expect(await library.findOrigin(id)).toEqual(origin);
      expect(await library.findOrigin(artifactId)).toBeNull();
      // The same person made both artifacts, so it is not a reuse.
      expect((await library.findStatistics(artifactId)).reuses).toBe(0);
      const copy = {
        ...commit,
        artifactId: "art_of_reader",
        chosenIcon: drawing,
        contentToken: "content-of-reader",
        idempotencyKey: "create-of-reader",
        principalId: reader.id,
        versionId: "ver_of_reader",
      };
      await repository.commitNewArtifact(copy);
      expect((await library.findStatistics(artifactId)).reuses).toBe(1);
      expect(await iconOf("art_of_reader")).toEqual(drawing);

      expect([await mark(null), await mark(null)]).toEqual([true, true]);
      expect(await library.findTemplate(artifactId)).toBeNull();
      await mark("Again");
      const {items} = await repository.listArtifactActions({
        artifactId,
        cursor: null,
        limit: 50,
        projectId,
      });
      expect(items.filter(({action}) => action === artifactActionKinds.changeTemplate))
        .toHaveLength(4);
      await fixture.deleteArtifact(owner);
      expect(await fixture.storage.rows("SELECT artifact_id FROM artifact_templates"))
        .toEqual([]);
      expect(await library.findOrigin(id)).toEqual(origin);
      expect(await mark("Too late")).toBe(false);
    });

    test("an artifact has one page report, and only its current version can have it", async () => {
      const {library} = connections[0];
      const {currentVersionId: versionId} = fixture.artifact;
      const error = {
        kind: "script",
        line: 3,
        message: "ReferenceError: total is not defined",
        path: "index.html",
        source: null,
      } as const;
      const save = (errors: readonly PageError[], savedVersionId = versionId) =>
        library.savePageReport({
          artifactId,
          errors,
          openedAt: now,
          projectId,
          versionId: savedVersionId,
        });
      expect(await library.findPageReport(artifactId)).toBeNull();
      expect(await save([error], "ver_other")).toBe(false);
      expect(await library.findPageReport(artifactId)).toBeNull();
      expect(await save([error])).toBe(true);
      expect(await connections[1].library.findPageReport(artifactId))
        .toEqual({errors: [error], openedAt: now});
      expect(await save([])).toBe(true);
      expect(await library.findPageReport(artifactId)).toEqual({errors: [], openedAt: now});
      await fixture.deleteArtifact(owner);
      expect(await fixture.storage.rows("SELECT artifact_id FROM artifact_page_reports"))
        .toEqual([]);
      expect(await save([error])).toBe(false);
    });

    test("the statistics count each other person, a new owner does not count, and a delete removes them", async () => {
      const {library} = connections[0];
      const other = connections[1].library;
      const later = "2026-12-27T12:00:00.000Z";
      const view = (principalId: string, viewedAt = now, id = artifactId) =>
        library.recordView({artifactId: id, principalId, viewedAt});
      const unused = {lastViewedAt: null, people: 0, publicViews: 0, reuses: 0, views: 0};
      expect(await library.findStatistics(artifactId)).toEqual(unused);
      expect(await library.listStatistics(everything, 10)).toEqual([]);
      expect(await library.listViewers(artifactId, 10)).toEqual([]);

      await Promise.all([view(reader.id), other.recordView({
        artifactId, principalId: reader.id, viewedAt: now,
      })]);
      await view("member_guest", later);
      await view(owner.id, later);
      await view(reader.id, now, "art_unknown");
      await Promise.all([library.recordPublicView(artifactId), other.recordPublicView(artifactId)]);
      await library.recordPublicView("art_unknown");
      const used = {lastViewedAt: later, people: 2, publicViews: 2, reuses: 0, views: 3};
      expect(await other.findStatistics(artifactId)).toEqual(used);
      expect(await library.listViewers(artifactId, 10)).toEqual([
        {lastViewedAt: later, principalId: "member_guest", views: 1},
        {lastViewedAt: now, principalId: reader.id, views: 2},
      ]);
      expect(await library.listViewers(artifactId, 1)).toHaveLength(1);
      expect(await library.listStatistics(everything, 10)).toEqual([{
        ...used,
        artifactId,
        name: fixture.artifact.name,
        projectId,
        projectName: expect.any(String),
      }]);

      expect(await library.findViewerActivity()).toBe(true);
      const change = {changedAt: now, principalId: owner.id};
      await library.setViewerActivity({...change, shown: false});
      expect(await other.findViewerActivity()).toBe(false);
      await other.setViewerActivity({...change, shown: true});
      expect(await library.findViewerActivity()).toBe(true);

      await fixture.deleteArtifact(owner);
      expect(await library.listStatistics(everything, 10)).toEqual([]);
      await view(reader.id);
      await library.recordPublicView(artifactId);
      expect(await fixture.storage.rows("SELECT artifact_id FROM artifact_viewers")).toEqual([]);
      expect(await fixture.storage.rows("SELECT artifact_id FROM artifact_public_views")).toEqual([]);
    });

    test("an app of a person has one row, with its first and its last connection", async () => {
      const [{library}, {library: other}] = connections;
      const record = (app: string, connectedAt: string, principalId = owner.id) =>
        library.recordAiConnection({app, connectedAt, maximumApps: 2, principalId});
      const later = "2026-12-26T13:00:00.000Z";
      const latest = "2026-12-26T14:00:00.000Z";
      expect(await library.listAiConnections([owner.id])).toEqual([]);

      await record("claude-code", now);
      await record("codex", later);
      await record("claude-code", latest);
      // A process with an earlier clock does not move the last connection back.
      await record("claude-code", later);
      await record("over-the-limit", latest);
      expect(await other.listAiConnections([owner.id])).toEqual([
        {app: "claude-code", firstConnectedAt: now, lastConnectedAt: latest},
        {app: "codex", firstConnectedAt: later, lastConnectedAt: later},
      ]);

      await record("codex", latest, reader.id);
      expect(await other.listAiConnections([reader.id])).toEqual([
        {app: "codex", firstConnectedAt: latest, lastConnectedAt: latest},
      ]);
      expect(await other.listAiConnections([owner.id, reader.id])).toEqual([
        {app: "claude-code", firstConnectedAt: now, lastConnectedAt: latest},
        {app: "codex", firstConnectedAt: later, lastConnectedAt: latest},
      ]);
    });

    test("the appearance keeps each choice until its removal, and its read has no image", async () => {
      const [{library}, {library: other}] = connections;
      const change = {changedAt: now, principalId: owner.id};
      const nothing = {color: null, logos: {dark: null, light: null}, theme: null};
      expect(await library.findAppearance()).toEqual(nothing);
      expect(await library.findAppearanceLogo("light")).toBeNull();

      await library.setAppearance({...change, color: "#1a7f5a", theme: "tide"});
      const bytes = Uint8Array.from({length: 40_000}, (_value, index) => index % 256);
      await library.setAppearanceLogo({
        ...change,
        logo: {bytes, mediaType: "image/webp", version: "0123456789abcdef"},
        mode: "dark",
      });
      expect(await other.findAppearance()).toEqual({
        color: "#1a7f5a",
        logos: {dark: "0123456789abcdef", light: null},
        theme: "tide",
      });
      expect(await other.findAppearanceLogo("dark")).toEqual({bytes, mediaType: "image/webp"});
      expect(await other.findAppearanceLogo("light")).toBeNull();

      await other.setAppearance({...change, theme: "forest"});
      expect(await library.findAppearance()).toMatchObject({color: "#1a7f5a", theme: "forest"});
      await other.setAppearance({...change, color: null, theme: null});
      await other.setAppearanceLogo({...change, logo: null, mode: "dark"});
      expect(await library.findAppearance()).toEqual(nothing);
    });

    test("a version has one generator, a later version uses it, and a delete removes all", async () => {
      const {library} = connections[0];
      const {currentVersionId: firstVersionId} = fixture.artifact;
      const content: GeneratorContent = {
        command: "python build.py",
        entryPath: "build.py",
        files: [{
          mediaType: "text/plain; charset=utf-8",
          path: "build.py",
          savedBy: {name: "Library owner", principalId: owner.id},
          sha256: "a".repeat(64),
          size: 12,
        }],
        savedAt: now,
        warnings: [{kind: "private_path", line: 3, path: "build.py"}],
      };
      const save = (versionId: string, change: Partial<GeneratorContent> = {}) =>
        library.saveGenerator({...content, ...change, artifactId, projectId, versionId});
      const find = (versionId: string) =>
        connections[1].library.findGenerator(artifactId, versionId);

      expect(await find(firstVersionId)).toBeNull();
      expect(await save("ver_other")).toBe(false);
      expect(await save(firstVersionId)).toBe(true);
      expect(await save(firstVersionId, {command: null})).toBe(true);
      const first = {
        ...content,
        command: null,
        versionId: firstVersionId,
        versionNumber: 1,
      };
      expect(await find(firstVersionId)).toEqual(first);
      expect(await find("ver_other")).toBeNull();

      const {currentVersionId: secondVersionId} = await fixture.publishVersion(owner);
      expect(await find(secondVersionId)).toEqual(first);
      expect(await save(firstVersionId)).toBe(false);
      expect(await save(secondVersionId, {warnings: []})).toBe(true);
      expect(await find(secondVersionId)).toMatchObject({versionNumber: 2, warnings: []});
      expect(await find(firstVersionId)).toEqual(first);

      expect(await library.deleteGenerators("prj_other", artifactId)).toBe(0);
      expect(await library.deleteGenerators(projectId, artifactId)).toBe(2);
      expect(await find(secondVersionId)).toBeNull();

      expect(await save(secondVersionId)).toBe(true);
      await fixture.deleteArtifact(owner, secondVersionId);
      expect(await fixture.storage.rows("SELECT artifact_id FROM artifact_generators"))
        .toEqual([]);
      expect(await save(secondVersionId)).toBe(false);
    });

    test("a project has one design system, and only readers of the artifact find it", async () => {
      const {library} = connections[0];
      const choose = (id: string | null) =>
        library.setDesignSystem({artifactId: id, chosenAt: now, projectId});
      const chosen = (scope: RestrictedArtifactScope = everything, limit = 20) =>
        connections[1].library.listDesignSystems(scope, limit);
      expect(await chosen()).toEqual([]);
      expect(await choose("art_other")).toBe(false);
      expect([await choose(artifactId), await choose(artifactId)]).toEqual([true, true]);
      const {currentVersionId, name: artifactName} = fixture.artifact;
      expect(await chosen()).toMatchObject([{
        artifactId,
        currentVersionId,
        description: null,
        entryPath: "index.html",
        name: artifactName,
        projectId,
      }]);
      expect(await chosen({kind: "none"})).toHaveLength(1);
      expect(await chosen(everything, 0)).toEqual([]);
      expect(await choose(null)).toBe(true);
      expect(await chosen()).toEqual([]);
      await choose(artifactId);
      await fixture.deleteArtifact(owner);
      expect(await fixture.storage.rows("SELECT artifact_id FROM project_design_systems"))
        .toEqual([]);
      expect(await choose(artifactId)).toBe(false);
    });
  });
}
