import {afterEach, beforeEach, describe, expect, test} from "vitest";
import {z} from "zod";

import {ClosedProjectClient, type Person} from "../support/closed-project.js";
import {errorSchema, type RestrictedAccessClient} from "../support/restricted-access.js";
import {
  createTestInstallation,
  removeTestInstallation,
  type RunningTestServer,
  startTestServer,
  type TestInstallation,
} from "../support/runtime-harness.js";

const folderSchema = z.object({folder: z.object({id: z.string()}).loose()}).loose();
const foldersSchema = z.object({folders: z.array(z.object({name: z.string()}).loose())}).loose();
const artifactSchema = z.object({
  artifact: z.object({accessSetting: z.string()}).loose(),
}).loose();

describe("the people of a project", () => {
  let client: RestrictedAccessClient;
  let installation: TestInstallation;
  let projects: ClosedProjectClient;
  let server: RunningTestServer;
  let ada: Person;
  let ben: Person;
  let cara: Person;

  beforeEach(async () => {
    installation = await createTestInstallation();
    server = await startTestServer(installation);
    projects = await ClosedProjectClient.start(server, installation);
    ({client} = projects);
    ada = await projects.person("Ada");
    ben = await projects.person("Ben");
    cara = await projects.person("Cara");
  });

  afterEach(async () => {
    await server.stop();
    await removeTestInstallation(installation);
  });

  const share = async (project: string, name: string) => {
    const page = await projects.publish(ada.key, project, name);
    const shared = await client.api(
      ada,
      "PATCH",
      `/api/v1/artifacts/${page.artifactId}/access?projectId=${project}`,
      {accessSetting: "public_link", expectedCurrentVersionId: page.versionId},
    );
    expect(shared.status).toBe(200);
    return page;
  };

  test("PRJ-009-B: a member creates a closed project, each person in it renames it and adds people, and the record names them", async () => {
    const project = await projects.createProject(ada, "Acquisition");
    await projects.publish(ada.key, project, "Terms");
    await share(project, "Letter");
    expect(await projects.describe(ada, project))
      .toEqual({access: "closed", manages: true, mayClose: true, publicLinks: 1});

    // A part of the name or of the email finds a member outside the list.
    expect(await projects.candidates(ada, project, "BEN")).toEqual(["Ben"]);
    expect(await projects.candidates(ada, project, "cara@")).toEqual(["Cara"]);
    expect(await projects.candidates(ada, project, "ada")).toEqual([]);
    expect(await projects.candidates(ada, project, "b")).toEqual([]);
    expect((await projects.add(ada, project, ben.id)).status).toBe(200);
    expect(await projects.candidates(ada, project, "ben")).toEqual([]);
    expect(await projects.projectNames(ben)).toContain("Acquisition");
    expect(await client.listedNames(ben, `?projectId=${project}`))
      .toEqual(expect.arrayContaining(["Letter", "Terms"]));

    expect(await projects.describe(ben, project))
      .toEqual({access: "closed", manages: false, mayClose: true, publicLinks: 1});
    expect((await projects.rename(ben, project, "Purchase")).status).toBe(200);
    expect((await projects.add(ben, project, cara.id)).status).toBe(200);
    expect(await projects.projectNames(cara)).toContain("Purchase");

    // The creator archives the project, and an owner opens it.
    expect((await projects.archive(ada, project)).status).toBe(200);
    expect((await projects.unarchive(ada, project)).status).toBe(200);
    expect(await projects.describe(client.administrator, project))
      .toMatchObject({access: "closed", manages: true});
    expect((await projects.setAccess(client.administrator, project, "open")).status).toBe(200);

    const recorded = projects.recordedActions(project);
    expect(recorded.slice(0, 4)).toEqual([
      {action: "close", personId: null, principalId: ada.id},
      {action: "add_person", personId: ada.id, principalId: ada.id},
      {action: "add_person", personId: ben.id, principalId: ada.id},
      {action: "add_person", personId: cara.id, principalId: ben.id},
    ]);
    expect(recorded.slice(4).map(({action}) => action)).toEqual(["open"]);
  });

  test("PRJ-009-F: another person cannot open, close, or archive a project or remove a person, and only an active member is added", async () => {
    const open = await projects.createProject(ada, "Handbook", "open");
    expect(await projects.describe(ben, open)).toMatchObject({manages: false});
    expect((await projects.setAccess(ben, open, "closed")).status).toBe(403);
    expect((await projects.archive(ben, open)).status).toBe(403);
    expect((await projects.rename(ben, open, "Guide")).status).toBe(200);

    const project = await projects.createProject(ada, "Acquisition");
    await projects.add(ada, project, ben.id);
    await projects.add(ada, project, cara.id);
    expect((await projects.remove(ben, project, cara.id)).status).toBe(403);
    expect((await projects.setAccess(ben, project, "open")).status).toBe(403);
    expect((await projects.archive(ben, project)).status).toBe(403);
    // A key finds no member and is not a manager, also with each capability.
    expect(await projects.describe(ada.key, project)).toMatchObject({manages: false});
    const search = await client.api(
      ada.key,
      "POST",
      `/api/v1/projects/${project}/people/find`,
      {text: "Ben"},
    );
    expect(search.status).toBe(403);

    const refused = await projects.setAccess(client.administrator, "prj_default", "closed");
    expect(refused.status).toBe(409);
    expect(errorSchema.parse(await refused.json()).error.message)
      .toBe("The default project is always open.");
    expect(await projects.describe(client.administrator, "prj_default"))
      .toMatchObject({manages: true, mayClose: false});

    const dora = await projects.person("Dora");
    const service = await client.issueKey(null, "Service");
    const deactivated = await client.api(
      client.administrator,
      "POST",
      `/api/v1/members/${dora.id}/deactivate`,
    );
    expect(deactivated.status).toBe(200);
    expect(await projects.candidates(ada, project, "dora")).toEqual([]);
    expect(await projects.candidates(ada, project, "service")).toEqual([]);
    const added = await Promise.all(
      [dora.id, service.id, "member_00000000-0000-4000-8000-000000000000"]
        .map(async (memberId) => (await projects.add(ada, project, memberId)).status),
    );
    expect(added).toEqual([404, 404, 404]);
    expect(await projects.people(ada, project)).toHaveLength(3);

    // A creator who left the list has no right on the project.
    expect((await projects.remove(ada, project, ada.id)).status).toBe(204);
    const afterwards = await Promise.all([
      projects.rename(ada, project, "Mine"),
      projects.archive(ada, project),
      projects.setAccess(ada, project, "open"),
      projects.add(ada, project, ada.id),
      client.api(ada, "GET", `/api/v1/projects/${project}/access`),
    ]);
    expect(afterwards.map(({status}) => status)).toEqual([404, 404, 404, 404, 404]);
  });

  test("PRJ-010-F: a folder has no access setting, and a move to a folder does not change who reads an artifact", async () => {
    const project = await projects.createProject(ada, "Acquisition");
    await projects.add(ada, project, ben.id);
    const page = await share(project, "Letter");
    const folders = `/api/v1/projects/${project}/folders`;
    const withAccess = await client.api(ada, "POST", folders, {
      accessSetting: "restricted",
      name: "Private",
    });
    expect(withAccess.status).toBe(422);
    const {folder} = folderSchema.parse(
      await (await client.api(ada, "POST", folders, {name: "Drafts"})).json(),
    );
    expect(Object.keys(folder).filter((name) => /access|people/iu.test(name))).toEqual([]);

    const inProject = `projectId=${project}`;
    const artifact = `/api/v1/artifacts/${page.artifactId}`;
    // Each person in the project moves the artifact, and each one still reads it.
    const moved = await client.api(ben, "PUT", `${artifact}/folder?${inProject}`, {
      folderId: folder.id,
    });
    expect(moved.status).toBe(200);
    const read = async (actor: Person) => client.api(actor, "GET", `${artifact}?${inProject}`);
    expect(artifactSchema.parse(await (await read(ben)).json()).artifact.accessSetting)
      .toBe("public_link");
    expect((await read(ada)).status).toBe(200);
    expect((await read(cara)).status).toBe(404);
    expect((await client.api(null, "GET", `/api/v1/public/artifacts/${page.artifactId}`)).status)
      .toBe(200);

    expect((await client.api(cara, "GET", folders)).status).toBe(404);
    expect(foldersSchema.parse(await (await client.api(ben, "GET", folders)).json()).folders)
      .toMatchObject([{name: "Drafts"}]);
  });
});
