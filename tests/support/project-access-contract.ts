import {afterEach, beforeEach, describe, expect, test} from "vitest";

import {projectAccessModes} from "../../src/core/model.js";
import type {RestrictedArtifactScope} from "../../src/core/ports.js";
import {ArtifactDataFixture, browserPerson} from "./artifact-data.js";
import {
  documentInstallationId,
  type DocumentStorage,
  type DocumentStorageConnection,
} from "./document-storage.js";

const {closed, open} = projectAccessModes;
const owner = browserPerson("project-owner");
const now = "2026-12-29T12:00:00.000Z";
const later = "2026-12-29T13:00:00.000Z";
const author = {
  authorizedByPrincipalId: null,
  changedAt: now,
  principalId: owner.id,
};
const everything: RestrictedArtifactScope = {kind: "all"};
const nothing: RestrictedArtifactScope = {kind: "none"};
const as = (principalId: string): RestrictedArtifactScope => ({kind: "owned", principalId});

/** Define the storage behavior of closed projects for one database. */
export function defineProjectAccessContract({name, openStorage}: {
  readonly name: string;
  readonly openStorage: () => Promise<DocumentStorage>;
}): void {
  describe(`PRJ-005: closed projects on ${name}`, {timeout: 60_000}, () => {
    let fixture: ArtifactDataFixture;
    let connection: DocumentStorageConnection;
    let projectId: string;
    let artifactId: string;

    beforeEach(async () => {
      fixture = await ArtifactDataFixture.start(owner, {}, openStorage);
      connection = await fixture.storage.connect();
      ({id: artifactId, projectId} = fixture.artifact);
    }, 60_000);

    afterEach(async () => {
      await connection.close();
      await fixture.close();
    });

    const change = (access: "closed" | "open", people: readonly string[] = [owner.id]) =>
      connection.repository.projectAccess.changeAccess({access, author, people, projectId});

    const person = (personId: string) => ({author, personId, projectId});

    const actions = async () =>
      (await fixture.storage.rows(
        "SELECT action, person_id FROM project_access_actions",
      )).map((row) => [row["action"], row["person_id"]]);

    /** What one reader finds of the test project in the lists of all projects. */
    const visible = async (scope: RestrictedArtifactScope) => {
      const {library, repository} = connection;
      const [projects, statistics, systems] = await Promise.all([
        repository.listProjects(scope),
        library.listStatistics(scope, 10),
        library.listDesignSystems(scope, 10),
      ]);
      return {
        projects: projects.filter(({id}) => id === projectId).length,
        statistics: statistics.length,
        systems: systems.length,
      };
    };
    const all = {projects: 1, statistics: 1, systems: 1};
    const none = {projects: 0, statistics: 0, systems: 0};

    test("each list of all projects hides a closed project from a person outside its list, and shows it again after it opens", async () => {
      const {library, repository} = connection;
      await library.setDesignSystem({artifactId, chosenAt: now, projectId});
      await library.recordPublicView(artifactId);
      expect(await visible(as("outsider"))).toEqual(all);
      expect(await visible(nothing)).toEqual(all);

      await change(closed);
      await repository.projectAccess.addPerson(person("listed"));
      expect(await visible(everything)).toEqual(all);
      expect(await visible(as(owner.id))).toEqual(all);
      expect(await visible(as("listed"))).toEqual(all);
      expect(await visible(as("outsider"))).toEqual(none);
      expect(await visible(nothing)).toEqual(none);

      await repository.projectAccess.removePerson(person("listed"));
      expect(await visible(as("listed"))).toEqual(none);
      await change(open);
      expect(await visible(as("outsider"))).toEqual(all);
    });

    test("a mailbox outside the list gets no work and no comment of a closed project", async () => {
      const {repository} = connection;
      const {id: agentId} = await repository.registerAgent({
        agentSessionId: null,
        capabilities: {beacon: false, evidence: "mailbox"},
        connectionKey: "project-mailbox",
        displayName: "Robot",
        id: "agt_robot",
        installationId: documentInstallationId,
        kind: "mcp-mailbox",
        principalId: "service:robot",
        principalKind: "service",
        registeredAt: now,
        workingDirectory: "(mcp mailbox)",
      });
      const sender = {
        authorizedByPrincipalId: null,
        displayName: owner.displayName,
        principalId: owner.id,
        principalKind: owner.kind,
      };
      await repository.commentWatches.watch({
        agentId,
        artifactId,
        maximumWatches: 10,
        now,
        restrictedScope: nothing,
      });
      await repository.createDispatch({
        agentDisplayName: "Robot",
        agentId,
        content: {
          artifactId,
          artifactName: fixture.artifact.name,
          kind: "page_message",
          text: "Do this",
          versionId: fixture.artifact.currentVersionId,
          versionNumber: 1,
        },
        createdAt: now,
        id: "dsp_contract",
        idempotencyKey: "contract-dispatch",
        installationId: documentInstallationId,
        note: null,
        projectId,
        restrictedScope: nothing,
        sender,
        threadIds: [],
      });
      await repository.createThread({
        anchor: null,
        artifactId,
        author: sender,
        body: "A comment",
        createdAt: later,
        id: "cmt_contract",
        idempotencyKey: "contract-comment",
        installationId: documentInstallationId,
        path: null,
        projectId,
        versionId: fixture.artifact.currentVersionId,
      });
      const notices = () =>
        repository.commentWatches.listNotices({
          agentId,
          now: "2026-12-29T14:00:00.000Z",
          restrictedScope: nothing,
        });
      const claim = (heartbeat: boolean) =>
        repository.claimNextDispatch(agentId, later, heartbeat, nothing);

      expect(await notices()).toHaveLength(1);
      await change(closed);
      expect(await claim(true)).toBeNull();
      expect(await claim(false)).toBeNull();
      expect(await notices()).toEqual([]);
      await change(open);
      // The loss of the access ended the subscription. The work still waits.
      expect(await notices()).toEqual([]);
      expect(await claim(false)).toMatchObject({id: "dsp_contract", state: "claimed"});
    });

    test("the list has each person once, and each change has one action", async () => {
      const {projectAccess} = connection.repository;
      // An open project takes no person.
      expect(await projectAccess.addPerson(person("listed"))).toBe(false);
      expect(await actions()).toEqual([]);

      await Promise.all([change(closed), change(closed)]);
      expect(await Promise.all([
        projectAccess.addPerson(person("listed")),
        projectAccess.addPerson(person("listed")),
      ])).toEqual([true, true]);
      expect((await projectAccess.listPeople(projectId)).map(({principalId}) => principalId))
        .toEqual(expect.arrayContaining([owner.id, "listed"]));
      expect(await projectAccess.listPeople(projectId)).toHaveLength(2);
      expect(await projectAccess.findEntry(projectId, "listed"))
        .toEqual({access: closed, listed: true});
      expect(await projectAccess.findEntry(projectId, "outsider"))
        .toEqual({access: closed, listed: false});
      expect(await projectAccess.findEntry(projectId, null))
        .toEqual({access: closed, listed: false});
      expect(await projectAccess.findEntry("prj_unknown", owner.id)).toBeNull();

      await Promise.all([
        projectAccess.removePerson(person("listed")),
        projectAccess.removePerson(person("listed")),
      ]);
      await Promise.all([change(open), change(open)]);
      expect(await actions()).toEqual(expect.arrayContaining([
        ["add_person", "listed"],
        ["add_person", owner.id],
        ["close", null],
        ["open", null],
        ["remove_person", "listed"],
      ]));
      expect(await actions()).toHaveLength(5);
      // The project keeps its list for the next time that it closes.
      expect((await projectAccess.listPeople(projectId)).map(({principalId}) => principalId))
        .toEqual([owner.id]);
    });

    test("PRJ-009: a project counts the artifacts that a public link opens", async () => {
      const {countPublicLinks} = connection.repository.projectAccess;
      expect(await countPublicLinks(projectId)).toBe(0);
      await connection.repository.changeAccessSetting({
        accessSetting: "public_link",
        artifactId,
        authorizedByPrincipalId: null,
        createdAt: now,
        expectedAccessSetting: fixture.artifact.accessSetting,
        expectedCurrentVersionId: fixture.artifact.currentVersionId,
        idempotencyKey: "contract-public-link",
        inputDigest: "contract-public-link",
        principalId: owner.id,
        projectId,
      });
      expect(await countPublicLinks(projectId)).toBe(1);
      expect(await countPublicLinks("prj_unknown")).toBe(0);
    });

    test("a new closed project has its creator in the list from the first moment", async () => {
      const {repository} = connection;
      const created = await repository.createProject({
        access: closed,
        archivedAt: null,
        authorizedByPrincipalId: null,
        createdAt: now,
        creatorPrincipalId: owner.id,
        id: "prj_contract",
        installationId: documentInstallationId,
        name: "Acquisition",
      });
      expect(created.access).toBe(closed);
      expect(await repository.projectAccess.findEntry("prj_contract", owner.id))
        .toEqual({access: closed, listed: true});
      expect(await actions()).toEqual(expect.arrayContaining([
        ["close", null],
        ["add_person", owner.id],
      ]));
    });

    test("PRJ-008: a closed project has no work for Git and leaves the estimate", async () => {
      const {repository} = connection;
      const limits = {
        fileCopyBytes: 1_000_000,
        logicalCopiedBytes: 0,
        logicalReservedBytes: 0,
        storageBudgetBytes: null,
        versionCopyBytes: 1_000_000,
      };
      const enable = () =>
        repository.storeProjectGitHistorySetting({
          enabled: true,
          limits,
          projectId,
          updatedAt: now,
          updatedByPrincipalId: owner.id,
        });
      await enable();
      expect(await repository.estimateProjectGitHistory(projectId, limits))
        .toMatchObject({repositories: 1});
      const job = await repository.claimGitHistoryJob(later, later);
      expect(job).toMatchObject({artifactId, kind: "mirror-version"});
      await repository.recordGitHistoryRepository({
        artifactId,
        defaultBranch: "main",
        projectId,
        provider: "cloudflare-artifacts",
        remoteUrl: "https://git.example.test/repository.git",
        repositoryName: "repository",
        status: "provisioned",
      }, now);

      await change(closed);
      expect(await repository.readProjectGitHistorySetting(projectId))
        .toMatchObject({enabled: false});
      expect(await repository.estimateProjectGitHistory(projectId, limits))
        .toMatchObject({repositories: 0});
      // The repository of the job that still runs is deleted, and nothing is copied.
      expect(await repository.claimGitHistoryJob(later, later))
        .toMatchObject({artifactId, kind: "delete-repository"});
    });
  });
}
