import {mkdtemp, realpath, rm, writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import path from "node:path";

import {Effect, Redacted} from "effect";
import {afterEach, beforeEach, describe, expect, test} from "vitest";
import {z} from "zod";

import {
  defaultGitHistoryFileCopyBytes,
  defaultGitHistoryVersionCopyBytes,
} from "../../src/git-history/git-history-capability.js";
import {
  projectChanges,
  projectReads,
  projectReadTools,
  type ProjectTarget,
  unknownTarget,
  withoutTarget,
} from "../support/closed-project-routes.js";
import {
  ClosedProjectClient,
  everyCapability,
  type Person,
  type PublishedPage,
} from "../support/closed-project.js";
import {RecordingGitHistoryProvider} from "../support/git-history-provider.js";
import {
  type Actor,
  type KeyActor,
  observe,
  type RestrictedAccessClient,
} from "../support/restricted-access.js";
import {
  createTestInstallation,
  fetchVersion,
  removeTestInstallation,
  type RunningTestServer,
  startTestServer,
  type TestInstallation,
} from "../support/runtime-harness.js";

const bootstrapSchema = z.object({bootstrapUrl: z.string()}).loose();
const linkedSchema = z.object({
  artifact: z.object({id: z.string()}).loose(),
  links: z.object({live: z.string()}).loose(),
}).loose();
const estimateSchema = z.object({
  estimate: z.object({repositories: z.number().int()}).loose(),
}).loose();
const gitHistorySchema = z.object({
  gitHistory: z.object({enabled: z.boolean()}).loose(),
}).loose();

/** The Git worker looks for a job each second. */
const twoWorkerTurns = 2_200;

describe("closed projects: open pages, keys, and the Git mirror", () => {
  let client: RestrictedAccessClient;
  let installation: TestInstallation;
  let projects: ClosedProjectClient;
  let provider: RecordingGitHistoryProvider;
  let server: RunningTestServer;
  let sourceRoot: string;
  let ada: Person;
  let ben: Person;

  beforeEach(async () => {
    installation = await createTestInstallation();
    sourceRoot = await realpath(await mkdtemp(path.join(tmpdir(), "closed-project-")));
    provider = new RecordingGitHistoryProvider();
    server = await startTestServer(installation, {
      gitHistory: {
        _tag: "CloudflareArtifactsRest",
        apiToken: Redacted.make("closed-project-test-token"),
        capability: {
          limits: {
            fileCopyBytes: defaultGitHistoryFileCopyBytes,
            logicalCopiedBytes: 0,
            logicalReservedBytes: 0,
            storageBudgetBytes: null,
            versionCopyBytes: defaultGitHistoryVersionCopyBytes,
          },
          provider: "cloudflare-artifacts",
          providerState: "checking",
        },
        identity: {
          accountId: "closed-project-account",
          namespace: "closed-project-namespace",
          provider: "cloudflare-artifacts",
        },
        issues: [],
      },
      gitHistoryHealthProbe: {check: () => Effect.succeed({state: "available"})},
      gitHistoryProvider: provider,
      linkRoots: [sourceRoot],
      linkedFiles: "on",
    });
    projects = await ClosedProjectClient.start(server, installation);
    ({client} = projects);
    ada = await projects.person("Ada");
    ben = await projects.person("Ben");
  });

  afterEach(async () => {
    await server.stop();
    await removeTestInstallation(installation);
    await rm(sourceRoot, {force: true, recursive: true});
  });

  test("PRJ-006-B: a listed person keeps the open page, its preview, its live view, and its data after the project closes", async () => {
    const project = await projects.createProject(ada, "Handbook", "open");
    const open = await openEverything(ben, project);
    await projects.setAccess(ada, project, "closed");
    await projects.add(ada, project, ben.id);
    expect(await open.statuses()).toEqual({
      changes: 200,
      data: 200,
      live: 200,
      page: 200,
      preview: 200,
    });
  });

  test("PRJ-006-F: after a project closes or a person leaves its list, each open page of this person stops, also when its session is put back", async () => {
    const project = await projects.createProject(ada, "Handbook", "open");
    const {live, page, statuses} = await openEverything(ben, project);
    const stopped = {changes: 404, data: 404, live: 401, page: 401, preview: 401};
    expect(await statuses()).toEqual({
      changes: 200,
      data: 200,
      live: 200,
      page: 200,
      preview: 200,
    });

    const beforeClose = projects.sessionRows(ben.id);
    expect(beforeClose.length).toBeGreaterThanOrEqual(3);
    await projects.setAccess(ada, project, "closed");
    expect(await statuses()).toEqual(stopped);
    projects.restoreSessionRows(beforeClose);
    expect(await statuses()).toEqual(stopped);

    await projects.add(ada, project, ben.id);
    const listed = await openPage(ben, project, page, live);
    expect((await listed.statuses()).page).toBe(200);
    const beforeRemoval = projects.sessionRows(ben.id);
    await projects.remove(ada, project, ben.id);
    expect(await listed.statuses()).toEqual(stopped);
    projects.restoreSessionRows(beforeRemoval);
    expect(await listed.statuses()).toEqual(stopped);
  });

  test("PRJ-007-B: the keys of a listed member and of a listed administrator read and publish in a closed project", async () => {
    const project = await projects.createProject(ada, "Acquisition");
    const admin = await projects.person("Admin", "administrator");
    await projects.publish(ada.key, project, "Terms");
    await projects.add(ada, project, ben.id);
    await projects.add(ada, project, admin.id);
    for (const {id, key} of [ben, admin]) {
      // eslint-disable-next-line no-await-in-loop
      await projects.publish(key, project, `Page of ${id}`);
      // eslint-disable-next-line no-await-in-loop
      expect(await client.listedNames(key, `?projectId=${project}`))
        .toEqual(expect.arrayContaining(["Terms", `Page of ${id}`]));
      // eslint-disable-next-line no-await-in-loop
      expect(await projects.projectNames(key)).toContain("Acquisition");
    }
    // The capabilities of a key still limit it.
    const reader = await client.issueKey(ben.id, "Reader", ["artifact:read"]);
    expect(await projects.projectNames(reader)).toContain("Acquisition");
    await expect(projects.publish(reader, project, "Refused")).rejects.toThrow("AUTHORIZATION_DENIED");
  });

  test("PRJ-007-F: the key of an administrator outside the list, a service key, and the installation token get the answer of an unknown project", async () => {
    const project = await projects.createProject(ada, "Acquisition");
    const target = await projects.fill(ada.key, project);
    const admin = await projects.person("Admin", "administrator");
    const service = await client.issueKey(null, "Service", everyCapability);
    const token: KeyActor = {id: "installation", memberId: null, token: installation.apiToken};
    const agentId = await projects.registerAgent(service);
    // The person enters. The key of the same person does not.
    expect(await projects.projectNames(admin)).toContain("Acquisition");

    const requests = (selected: ProjectTarget) => [
      ...projectReads(selected),
      ...projectChanges(selected, {agentId, memberId: ben.id}),
    ];
    const observed = async (actor: KeyActor, selected: ProjectTarget) => ({
      routes: await Promise.all(requests(selected).map(async ([method, route, body]) => {
        const {body: text, status} = await observe(await client.api(actor, method, route, body));
        return [method, status, withoutTarget(text, selected)];
      })),
      tools: await Promise.all(projectReadTools(selected).map(async ([tool, input]) => {
        const {isError, structured} = await client.mcp(actor, tool, input);
        return [tool, isError, withoutTarget(JSON.stringify(structured), selected)];
      })),
    });
    for (const actor of [admin.key, service, token]) {
      // eslint-disable-next-line no-await-in-loop
      const hidden = await observed(actor, target);
      // eslint-disable-next-line no-await-in-loop
      expect(hidden).toEqual(await observed(actor, unknownTarget));
      expect(hidden.routes.filter(([, status]) => Number(status) < 400)).toEqual([]);
      expect(hidden.tools.filter(([, isError]) => isError !== true)).toEqual([]);
      // eslint-disable-next-line no-await-in-loop
      expect(await projects.projectNames(actor)).not.toContain("Acquisition");
      // eslint-disable-next-line no-await-in-loop
      const created = await client.api(actor, "POST", "/api/v1/projects", {
        access: "closed",
        name: "Created with a key",
      });
      // Only a person can be in the list of the new project.
      expect(created.status).toBe(actor === admin.key ? 201 : 403);
    }
  });

  test("PRJ-008-B: closing a project deletes its Git copies, turns its Git history off, and takes it out of the estimate", async () => {
    const project = await projects.createProject(ada, "Handbook", "open");
    await enableGitHistory(project);
    const page = await projects.publish(ada.key, project, "Welcome");
    await expect.poll(() => provider.commits.has(page.artifactId), {timeout: 8_000}).toBe(true);
    expect((await cloneToken(ada, project, page.artifactId)).status).toBe(201);

    await projects.setAccess(ada, project, "closed");
    await expect.poll(() => provider.repositories.has(page.artifactId), {timeout: 8_000})
      .toBe(false);
    const state = await client.api(ada, "GET", `/api/v1/projects/${project}/git-history`);
    expect(gitHistorySchema.parse(await state.json()).gitHistory.enabled).toBe(false);
    const estimate = await client.api(
      client.administrator,
      "POST",
      `/api/v1/projects/${project}/git-history/estimate`,
    );
    expect(estimateSchema.parse(await estimate.json()).estimate.repositories).toBe(0);
  });

  test("PRJ-008-F: a closed project sends nothing to Git, not a new version, not queued work, and not a repeated activation", async () => {
    const project = await projects.createProject(ada, "Handbook", "open");
    await enableGitHistory(project);
    const page = await projects.publish(ada.key, project, "Welcome");
    await expect.poll(() => provider.commits.has(page.artifactId), {timeout: 8_000}).toBe(true);

    // These versions are in the queue when the project closes.
    const second = await projects.publish(ada.key, project, "Queued", page);
    const queued = await projects.publish(ada.key, project, "Queued page");
    await projects.setAccess(ada, project, "closed");
    const sent = provider.commitRequests.length;
    const created = provider.createCalls;
    await projects.publish(ada.key, project, "After the close", second);
    await projects.publish(ada.key, project, "New page");
    const enabled = await client.api(
      client.administrator,
      "PUT",
      `/api/v1/projects/${project}/git-history`,
      {confirmEstimate: true, enabled: true},
    );
    expect(enabled.status).toBe(409);
    await new Promise((resolve) => setTimeout(resolve, twoWorkerTurns));
    expect(provider.commitRequests).toHaveLength(sent);
    expect(provider.createCalls).toBe(created);
    expect(provider.repositories.has(page.artifactId)).toBe(false);
    expect(provider.repositories.has(queued.artifactId)).toBe(false);

    const [closed, unknown] = await Promise.all([
      cloneToken(ada, project, page.artifactId),
      cloneToken(ada, project, unknownTarget.artifactId),
    ]);
    expect(closed.status).toBe(404);
    expect(await observe(closed)).toEqual(await observe(unknown));
  });

  /** Publish a page with data and a linked file, and open both as a person. */
  async function openEverything(person: Person, project: string) {
    const page = await projects.publish(ada.key, project, "Welcome");
    await projects.declare(ada, project, page);
    const source = path.join(sourceRoot, "notes.md");
    await writeFile(source, "# Notes\n");
    const linked = await client.api(ada.key, "POST", "/api/v1/artifacts/link", {
      path: source,
      projectId: project,
    });
    expect(linked.status).toBe(201);
    const {artifact, links} = linkedSchema.parse(await linked.json());
    return openPage(person, project, page, {artifactId: artifact.id, url: links.live});
  }

  /** Open one page, its preview, its live view, and its data as a person. */
  async function openPage(
    person: Person,
    project: string,
    page: PublishedPage,
    live: {readonly artifactId: string; readonly url: string},
  ) {
    const inProject = `projectId=${project}`;
    const artifact = `/api/v1/artifacts/${page.artifactId}`;
    await projects.accept(person, project, page.artifactId);
    const cookie = await projects.openContent(person, project, page.artifactId);
    const preview = await projects.openPreview(person, project, page);
    const issued = await client.api(
      person,
      "POST",
      `/api/v1/artifacts/${live.artifactId}/live-sessions?${inProject}`,
    );
    const {bootstrapUrl} = bootstrapSchema.parse(await issued.json());
    const exchanged = await fetchVersion(server, bootstrapUrl);
    const liveCookie = exchanged.headers.getSetCookie()
      .find((value) => value.includes("artifact_content="))
      ?.split(";")[0] ?? "";
    const statuses = async () => {
      const responses = await Promise.all([
        client.api(person, "GET", `${artifact}/data/changes?${inProject}`),
        client.api(person, "GET", `${artifact}/data/shared?${inProject}`),
        fetchVersion(server, live.url, "GET", {Cookie: liveCookie}),
        fetchVersion(server, page.versionUrl, "GET", {Cookie: cookie}),
        fetchVersion(server, preview),
      ]);
      const [changes, data, liveView, opened, previewed] = responses.map(({status}) => status);
      return {changes, data, live: liveView, page: opened, preview: previewed};
    };
    return {live, page, statuses};
  }

  async function enableGitHistory(project: string): Promise<void> {
    const enable = async () => {
      const response = await client.api(
        client.administrator,
        "PUT",
        `/api/v1/projects/${project}/git-history`,
        {confirmEstimate: true, enabled: true},
      );
      return response.status;
    };
    await expect.poll(enable, {timeout: 5_000}).toBe(200);
  }

  function cloneToken(actor: Actor, project: string, artifactId: string): Promise<Response> {
    return client.api(
      actor,
      "POST",
      `/api/v1/projects/${project}/artifacts/${artifactId}/history/clone-token`,
      {ttlSeconds: 60},
    );
  }
});
