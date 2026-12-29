import {afterEach, beforeEach, describe, expect, test} from "vitest";
import {z} from "zod";

import {publishVersion} from "../support/publishing.js";
import {
  type Actor,
  errorSchema,
  type KeyActor,
  type RequestBody,
  RestrictedAccessClient,
} from "../support/restricted-access.js";
import {
  createTestInstallation,
  removeTestInstallation,
  type RunningTestServer,
  startTestServer,
  type TestInstallation,
} from "../support/runtime-harness.js";

const listSchema = z.object({
  artifacts: z.array(z.object({
    currentVersionId: z.string(),
    folderId: z.string().nullable(),
    id: z.string(),
    name: z.string(),
    pinned: z.boolean(),
    projectId: z.string(),
  }).loose()),
  nextCursor: z.string().nullable(),
});
const folderSchema = z.object({id: z.string(), name: z.string()}).loose();
const folderAnswerSchema = z.object({folder: folderSchema});
const folderListSchema = z.object({
  folders: z.array(folderSchema.extend({artifactCount: z.number()})),
});
const placementSchema = z.object({
  artifactId: z.string(),
  folder: folderSchema.nullable(),
  pinned: z.boolean(),
}).strict();
const actionsSchema = z.object({
  actions: z.array(z.object({action: z.string()}).loose()),
}).loose();
const projectSchema = z.object({project: z.object({id: z.string()}).loose()});

describe("artifact library", () => {
  let installation: TestInstallation;
  let server: RunningTestServer;
  let client: RestrictedAccessClient;
  let ana: KeyActor;
  let ben: KeyActor;

  beforeEach(async () => {
    installation = await createTestInstallation();
    server = await startTestServer(installation);
    client = await RestrictedAccessClient.start(server, installation);
    ana = await client.member("Ana", "ana@example.com");
    ben = await client.member("Ben", "ben@example.com");
  });

  afterEach(async () => {
    await server.stop();
    await removeTestInstallation(installation);
  });

  const publish = async (
    name: string,
    accessSetting: "account_required" | "restricted" = "account_required",
    actor = ana,
  ) => (await client.publish(actor, installation, name, accessSetting)).artifact;

  const call = async (actor: KeyActor, tool: string, input: RequestBody) => {
    const answer = await client.mcp(actor, tool, input);
    expect(answer).toMatchObject({isError: false});
    return answer.structured;
  };
  const refusal = async (actor: KeyActor, tool: string, input: RequestBody) => {
    const {isError, structured} = await client.mcp(actor, tool, input);
    expect(isError).toBe(true);
    return errorSchema.parse(structured).error.code;
  };
  const list = async (actor: KeyActor, input: RequestBody = {}) =>
    listSchema.parse(await call(actor, "artifact_list", input));
  const namesOf = async (actor: KeyActor, input: RequestBody = {}) =>
    (await list(actor, input)).artifacts.map(({name}) => name);
  const createFolder = async (name: string) =>
    folderAnswerSchema.parse(await call(ana, "folder_create", {name})).folder;
  const folders = async (actor: KeyActor, input: RequestBody = {}) =>
    folderListSchema.parse(await call(actor, "folder_list", input)).folders;

  test("AGT-005-B: an agent finds an artifact by a part of its name on a later page", async () => {
    await publish("Relatório São Paulo");
    for (const index of [1, 2, 3, 4]) {
      // eslint-disable-next-line no-await-in-loop
      await publish(`Report ${index}`);
    }

    const firstPage = await list(ana, {limit: 2});
    expect(firstPage.artifacts.map(({name}) => name)).not.toContain("Relatório São Paulo");
    expect(await namesOf(ana, {limit: 2, query: "RIO SÃO"})).toEqual(["Relatório São Paulo"]);
    expect(await namesOf(ana, {query: "no such name"})).toEqual([]);

    const found: string[] = [];
    let cursor: string | null = null;
    do {
      // eslint-disable-next-line no-await-in-loop
      const page: z.infer<typeof listSchema> = await list(ana, {cursor, limit: 3, query: "report"});
      found.push(...page.artifacts.map(({name}) => name));
      cursor = page.nextCursor;
    } while (cursor !== null);
    expect(found.toSorted()).toEqual(["Report 1", "Report 2", "Report 3", "Report 4"]);
  });

  test("AGT-005-F: a search does not show a restricted artifact and refuses the cursor of another search", async () => {
    await publish("Plan one");
    await publish("Plan two");
    const secret = await publish("Plan secret", "restricted");

    expect(await namesOf(ana, {query: "plan"})).toContain("Plan secret");
    expect(await namesOf(ben, {query: "plan"})).toEqual(["Plan two", "Plan one"]);
    expect(await namesOf(ben, {query: "secret"})).toEqual([]);

    // A pin or a folder does not make the artifact visible to another person.
    const folder = await createFolder("Plans");
    await call(ana, "artifact_set_folder", {artifactId: secret.id, folderId: folder.id});
    expect(await namesOf(ana, {folderId: folder.id})).toEqual(["Plan secret"]);
    expect(await namesOf(ben, {folderId: folder.id})).toEqual([]);

    const {nextCursor} = await list(ana, {limit: 1, query: "plan"});
    expect(nextCursor).not.toBeNull();
    const other = {cursor: nextCursor, limit: 1};
    expect(await refusal(ana, "artifact_list", {...other, query: "secret"}))
      .toBe("INVALID_INPUT");
    expect(await refusal(ana, "artifact_list", {...other, pinned: true, query: "plan"}))
      .toBe("INVALID_INPUT");
    expect(await refusal(ana, "artifact_list", {folderId: "fld_unknown"}))
      .toBe("FOLDER_NOT_FOUND");
  });

  test("AGT-006-B: a folder keeps its artifact through a new version and a restore, and a pin belongs to one person", async () => {
    const guide = await publish("Guide");
    await publish("Other");
    const folder = await createFolder("  Field   work ");
    expect(folder.name).toBe("Field work");

    const moved = await call(ana, "artifact_set_folder", {
      artifactId: guide.id,
      folderId: folder.id,
    });
    expect(placementSchema.parse(moved)).toMatchObject({folder: {id: folder.id}, pinned: false});
    await call(ana, "artifact_set_pinned", {artifactId: guide.id, pinned: true});

    const second = await publishVersion(server, {...installation, apiToken: ana.token}, {
      artifactId: guide.id,
      content: "<!doctype html><p>Second</p>",
      expectedCurrentVersionId: guide.currentVersionId,
      idempotencyKey: crypto.randomUUID(),
    });
    await call(ana, "artifact_restore_version", {
      artifactId: guide.id,
      expectedCurrentVersionId: second.body.version.id,
      idempotencyKey: crypto.randomUUID(),
      versionId: guide.currentVersionId,
    });

    expect((await list(ana, {folderId: folder.id})).artifacts).toEqual([
      expect.objectContaining({
        currentVersionId: guide.currentVersionId,
        folderId: folder.id,
        id: guide.id,
        pinned: true,
      }),
    ]);
    expect(await namesOf(ana, {pinned: true})).toEqual(["Guide"]);
    expect(await namesOf(ben, {pinned: true})).toEqual([]);
    expect((await list(ben, {folderId: folder.id})).artifacts[0]?.pinned).toBe(false);

    // The move is an action. The pin is private and leaves no record.
    const history = await client.api(ana, "GET", `/api/v1/artifacts/${guide.id}/actions`);
    const actions = actionsSchema.parse(await history.json()).actions.map(({action}) => action);
    expect(actions.filter((action) => action === "change_folder")).toHaveLength(1);
    expect(actions.some((action) => action.includes("pin"))).toBe(false);

    const renamed = folderAnswerSchema.parse(
      await call(ben, "folder_rename", {folderId: folder.id, name: "Coast"}),
    );
    expect(renamed.folder).toMatchObject({id: folder.id, name: "Coast"});
    expect(await folders(ana)).toEqual([
      expect.objectContaining({artifactCount: 1, id: folder.id, name: "Coast"}),
    ]);

    await call(ana, "folder_delete", {folderId: folder.id});
    const [remaining] = (await list(ana, {query: "guide"})).artifacts;
    expect(remaining).toMatchObject({folderId: null, id: guide.id, pinned: true});
  });

  test("AGT-006-F: the library refuses a folder of another project and does not count or show an artifact that the person cannot read", async () => {
    const secret = await publish("Secret", "restricted");
    const folder = await createFolder("Shared");
    await call(ana, "artifact_set_folder", {artifactId: secret.id, folderId: folder.id});

    expect(await folders(ana)).toMatchObject([{artifactCount: 1}]);
    expect(await folders(ben)).toMatchObject([{artifactCount: 0}]);
    expect(await refusal(ben, "artifact_set_pinned", {artifactId: secret.id, pinned: true}))
      .toBe("ARTIFACT_NOT_FOUND");
    expect(await refusal(ben, "artifact_set_folder", {artifactId: secret.id, folderId: null}))
      .toBe("ARTIFACT_NOT_FOUND");
    expect((await client.api(ben, "GET", `/api/v1/artifacts/${secret.id}`)).status).toBe(404);

    expect(await refusal(ana, "folder_create", {name: "SHARED"})).toBe("FOLDER_ALREADY_EXISTS");
    expect(await refusal(ana, "folder_create", {name: "   "})).toBe("INVALID_INPUT");
    expect(await refusal(ana, "folder_create", {name: "x".repeat(81)})).toBe("INVALID_INPUT");

    // The HTTP routes of the browser have the same rules.
    const send = (actor: Actor, method: string, path: string, body?: RequestBody) =>
      client.api(actor, method, path, body);
    const created = await send(client.administrator, "POST", "/api/v1/projects", {name: "Second"});
    const {project} = projectSchema.parse(await created.json());
    const elsewhere = folderAnswerSchema.parse(await (await send(
      client.administrator,
      "POST",
      `/api/v1/projects/${project.id}/folders`,
      {name: "Shared"},
    )).json()).folder;
    const {projectId} = secret;
    expect(await refusal(ana, "artifact_set_folder", {
      artifactId: secret.id,
      folderId: elsewhere.id,
      projectId,
    })).toBe("FOLDER_NOT_FOUND");
    const put = await send(ana, "PUT", `/api/v1/artifacts/${secret.id}/folder?projectId=${projectId}`, {
      folderId: elsewhere.id,
    });
    expect(put.status).toBe(404);
    expect(errorSchema.parse(await put.json()).error.code).toBe("FOLDER_NOT_FOUND");
    const hidden = await send(ben, "GET", `/api/v1/artifacts/${secret.id}/library?projectId=${projectId}`);
    expect(hidden.status).toBe(404);
    expect((await list(ana, {folderId: folder.id, projectId})).artifacts[0]?.folderId).toBe(folder.id);

    // A key without the publish capability reads the folders and changes nothing.
    const reader = await client.issueKey(null, "Reader", ["artifact:read"]);
    expect(await folders(reader, {projectId})).toHaveLength(1);
    expect(await refusal(reader, "folder_delete", {folderId: folder.id, projectId})).toBe("AUTHORIZATION_DENIED");
  });

  test("ADM-023-B: a new name creates no version, and the list, the search, and the next version have it", async () => {
    const artifact = await publish("Harbor guide");
    const path = `/api/v1/artifacts/${artifact.id}/name?projectId=${artifact.projectId}`;
    const renamed = await client.api(ben, "PUT", path, {name: "  Maré São Paulo "});
    expect(renamed.status).toBe(200);
    expect(await renamed.json()).toEqual({artifactId: artifact.id, name: "Maré São Paulo"});

    expect(await client.read(ana, artifact.id)).toMatchObject({
      currentVersionId: artifact.currentVersionId, name: "Maré São Paulo",
    });
    expect(await namesOf(ana, {query: "MARÉ SÃO"})).toEqual(["Maré São Paulo"]);
    expect(await namesOf(ana, {query: "harbor"})).toEqual([]);
    await publishVersion(server, {...installation, apiToken: ana.token}, {
      artifactId: artifact.id,
      content: "<!doctype html><title>Second</title>",
      expectedCurrentVersionId: artifact.currentVersionId,
      idempotencyKey: `publish-${crypto.randomUUID()}`,
    });
    expect((await client.read(ana, artifact.id)).name).toBe("Maré São Paulo");
  });

  test("ADM-023-F: the server refuses a name without letters, a long name, and a person who cannot change the artifact", async () => {
    const secret = await publish("Secret", "restricted");
    const rename = async (actor: Actor, name: string) =>
      (await client.api(
        actor, "PUT", `/api/v1/artifacts/${secret.id}/name?projectId=${secret.projectId}`, {name},
      )).status;
    expect(await rename(ana, "   ")).toBe(422);
    expect(await rename(ana, "x".repeat(201))).toBe(422);
    expect(await rename(ben, "Mine")).toBe(404);
    const reader = await client.issueKey(ana.memberId, "Reader", ["artifact:read"]);
    expect(await rename(reader, "Mine")).toBe(403);
    expect((await client.read(ana, secret.id)).name).toBe("Secret");
  });
});
