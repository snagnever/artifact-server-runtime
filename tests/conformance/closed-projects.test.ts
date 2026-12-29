import {afterEach, beforeEach, describe, expect, test} from "vitest";
import {z} from "zod";

import {
  administratorChanges,
  conditionalProjectReads,
  projectChanges,
  projectChangeTools,
  projectReads,
  projectReadTools,
  type ProjectRequest,
  type ProjectTarget,
  type ProjectToolCall,
  unknownTarget,
  withoutTarget,
} from "../support/closed-project-routes.js";
import {ClosedProjectClient, everyCapability, type Person} from "../support/closed-project.js";
import {
  type Actor,
  errorSchema,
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

const toolListSchema = z.object({
  result: z.object({
    tools: z.array(z.object({inputSchema: z.unknown(), name: z.string()}).loose()),
  }).loose(),
}).loose();

/** Each call of an MCP tool that names a project. */
const calls = (selected: ProjectTarget) => [
  ...projectReadTools(selected),
  ...projectChangeTools(selected),
];

/** One recorded change of the access or of the list, by one person. */
const by = (principalId: string) => (action: string, personId: string | null = null) =>
  ({action, personId, principalId});

describe("closed projects", () => {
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

  test("PRJ-005-B: a listed person, an administrator, and an owner use a closed project on each route and tool", async () => {
    const project = await projects.createProject(ada, "Acquisition");
    const target = await projects.fill(ada.key, project);
    expect(await projects.people(ada, project)).toEqual(["Ada"]);
    expect((await projects.add(ada, project, cara.id)).status).toBe(200);
    expect(await projects.people(cara, project)).toEqual(["Ada", "Cara"]);
    const admin = await projects.person("Admin", "administrator");

    for (const actor of [ada, cara, admin, client.administrator]) {
      // eslint-disable-next-line no-await-in-loop
      expect(await projects.projectNames(actor)).toContain("Acquisition");
      // eslint-disable-next-line no-await-in-loop
      expect(await client.listedNames(actor, `?projectId=${project}`)).toEqual(["Terms"]);
      // eslint-disable-next-line no-await-in-loop
      await projects.accept(actor, project, target.artifactId);
      // eslint-disable-next-line no-await-in-loop
      const refused = (await answers(actor, projectReads(target), target))
        .filter(({status}) => status !== 200 && status !== 201);
      expect(refused).toEqual([]);
    }
    const tools = await toolAnswers(cara.key, projectReadTools(target), target);
    expect(tools.filter(({isError}) => isError).map(({tool}) => tool)).toEqual(["template_get"]);

    // A listed person changes what an ordinary member changes in an open project.
    const comment = await client.api(
      cara,
      "POST",
      `/api/v1/artifacts/${target.artifactId}/comments/${target.threadId}/replies?projectId=${project}`,
      {body: "Yes, it is final."},
    );
    expect(comment.status).toBe(201);
    await projects.publish(cara.key, project, "Letter");
    expect(await client.listedNames(ada, `?projectId=${project}`))
      .toEqual(expect.arrayContaining(["Letter", "Terms"]));

    // An open project stays available to each member.
    const open = await projects.createProject(ada, "Handbook", "open");
    await projects.publish(ada.key, open, "Welcome");
    expect(await client.listedNames(ben, `?projectId=${open}`)).toEqual(["Welcome"]);
  });

  test("PRJ-005-F: a person outside the list gets the answer of an unknown ID from each route and tool", async () => {
    const project = await projects.createProject(ada, "Acquisition");
    const target = await projects.fill(ada.key, project);
    const agentId = await projects.registerAgent(await client.issueKey(null, "Agent"));
    const requests = (selected: ProjectTarget) => [
      ...projectReads(selected),
      ...conditionalProjectReads(selected),
      ...projectChanges(selected, {agentId, memberId: ben.id}),
      ...administratorChanges(selected),
    ];
    await expectEachProjectTool(calls(target).map(([tool]) => tool));

    for (const actor of [ben, ben.key]) {
      // eslint-disable-next-line no-await-in-loop
      const hidden = await answers(actor, requests(target), target);
      // eslint-disable-next-line no-await-in-loop
      expect(hidden).toEqual(await answers(actor, requests(unknownTarget), unknownTarget));
      expect(hidden.filter(({status}) => status < 400 || status === 422)).toEqual([]);
    }
    const hidden = await toolAnswers(ben.key, calls(target), target);
    expect(hidden).toEqual(await toolAnswers(ben.key, calls(unknownTarget), unknownTarget));
    expect(hidden.filter(({isError}) => !isError)).toEqual([]);
    expect(hidden.filter(({answer}) => answer.includes("validation"))).toEqual([]);

    // Nothing changed, and nothing else shows the project.
    expect(await projects.people(ada, project)).toEqual(["Ada"]);
    expect(await client.listedNames(ada, `?projectId=${project}`)).toEqual(["Terms"]);
    expect(await projects.projectNames(ben)).not.toContain("Acquisition");
    expect(JSON.stringify((await client.mcp(ben.key, "project_list", {})).structured))
      .not.toContain("Acquisition");
  });

  test("PRJ-005: a person who leaves the list cannot replay an earlier change", async () => {
    const project = await projects.createProject(ada, "Acquisition");
    const page = await projects.publish(ada.key, project, "Terms");
    await projects.add(ada, project, ben.id);
    const route = `/api/v1/artifacts/${page.artifactId}/versions/${page.versionId}` +
      `/comments?projectId=${project}`;
    const reply = () =>
      client.api(ben, "POST", route, {body: "Noted."}, {idempotencyKey: "replayed-comment-0001"});
    expect((await reply()).status).toBe(201);
    expect((await projects.remove(ada, project, ben.id)).status).toBe(204);
    expect((await reply()).status).toBe(404);
  });

  test("PRJ-005: a public link in a closed project opens only its page, and names no project", async () => {
    const project = await projects.createProject(ada, "Acquisition");
    const page = await projects.publish(ada.key, project, "Terms");
    const other = await projects.publish(ada.key, project, "Letter");
    const shared = await client.api(
      ada,
      "PATCH",
      `/api/v1/artifacts/${page.artifactId}/access?projectId=${project}`,
      {accessSetting: "public_link", expectedCurrentVersionId: page.versionId},
    );
    expect(shared.status).toBe(200);

    const opened = await fetchVersion(server, page.versionUrl);
    expect(opened.status).toBe(200);
    expect(await opened.text()).toContain("Terms");
    const described = await client.api(null, "GET", `/api/v1/public/artifacts/${page.artifactId}`);
    expect(described.status).toBe(200);
    const text = await described.text();
    expect(text).toContain("Terms");
    expect(text).not.toContain("Acquisition");
    expect(text).not.toContain(project);
    expect((await fetchVersion(server, other.versionUrl)).status).toBe(401);
    expect((await client.api(null, "GET", `/api/v1/public/artifacts/${other.artifactId}`)).status)
      .toBe(404);
    // The link gives a member outside the list no more than it gives a visitor.
    expect((await client.api(ben, "GET", `/api/v1/artifacts/${page.artifactId}?projectId=${project}`)).status)
      .toBe(404);
  });

  test("PRJ-005: an artifact with Only me in a closed project needs the list and the ownership", async () => {
    const project = await projects.createProject(ada, "Acquisition");
    await projects.add(ada, project, ben.id);
    const page = await projects.publish(ben.key, project, "Draft");
    const route = `/api/v1/artifacts/${page.artifactId}?projectId=${project}`;
    const restricted = await client.api(
      ben,
      "PATCH",
      `/api/v1/artifacts/${page.artifactId}/access?projectId=${project}`,
      {accessSetting: "restricted", expectedCurrentVersionId: page.versionId},
    );
    expect(restricted.status).toBe(200);
    expect((await client.api(ben, "GET", route)).status).toBe(200);
    expect((await client.api(ada, "GET", route)).status).toBe(404);
    await projects.remove(ben, project, ben.id);
    expect((await client.api(ben, "GET", route)).status).toBe(404);
  });

  test("PRJ-005: only the creator in the list, an administrator, and an owner open and close a project", async () => {
    const project = await projects.createProject(ada, "Handbook", "open");
    expect((await projects.setAccess(ben, project, "closed")).status).toBe(403);
    expect((await projects.setAccess(ada.key, project, "closed")).status).toBe(403);
    expect((await projects.setAccess(client.administrator, "prj_default", "closed")).status)
      .toBe(409);
    expect((await projects.add(ada, project, ben.id)).status).toBe(409);

    // Closing lists the person who closes and the creator.
    const admin = await projects.person("Admin", "administrator");
    expect((await projects.setAccess(admin, project, "closed")).status).toBe(200);
    expect(await projects.people(ada, project)).toEqual(expect.arrayContaining(["Ada", "Admin"]));
    expect((await projects.setAccess(admin, project, "closed")).status).toBe(200);

    // A listed person adds people and leaves, and does not remove others.
    expect((await projects.add(ada, project, ben.id)).status).toBe(200);
    expect((await projects.add(ben, project, cara.id)).status).toBe(200);
    expect((await projects.add(ben, project, cara.id)).status).toBe(200);
    expect((await projects.remove(ben, project, cara.id)).status).toBe(403);
    expect((await projects.setAccess(ben, project, "open")).status).toBe(403);
    expect((await projects.remove(ben, project, ben.id)).status).toBe(204);
    expect((await projects.remove(ada, project, cara.id)).status).toBe(204);

    // A creator outside the list has no right on the project.
    expect((await projects.remove(ada, project, ada.id)).status).toBe(204);
    expect((await projects.setAccess(ada, project, "open")).status).toBe(404);
    expect((await projects.setAccess(admin, project, "open")).status).toBe(200);
    expect(await projects.projectNames(ben)).toContain("Handbook");

    const recorded = projects.recordedActions(project);
    expect(recorded[0]).toEqual(by(admin.id)("close"));
    expect(recorded.slice(1, 3)).toEqual(expect.arrayContaining([
      by(admin.id)("add_person", admin.id),
      by(admin.id)("add_person", ada.id),
    ]));
    expect(recorded.slice(3)).toEqual([
      by(ada.id)("add_person", ben.id),
      by(ben.id)("add_person", cara.id),
      by(ben.id)("remove_person", ben.id),
      by(ada.id)("remove_person", cara.id),
      by(ada.id)("remove_person", ada.id),
      by(admin.id)("open"),
    ]);
  });

  test("PRJ-005: only an active member of the installation is added, and a deactivated person enters again after the reactivation", async () => {
    const project = await projects.createProject(ada, "Acquisition");
    const service = await client.issueKey(null, "Service");
    const setStatus = async (status: "activate" | "deactivate") => {
      const response = await client.api(
        client.administrator,
        "POST",
        `/api/v1/members/${ben.id}/${status}`,
      );
      expect(response.status).toBe(200);
    };
    await setStatus("deactivate");
    const refusals = await Promise.all(
      [ben.id, service.id, "member_00000000-0000-4000-8000-000000000000"].map(
        async (memberId) => {
          const response = await projects.add(ada, project, memberId);
          return [response.status, errorSchema.parse(await response.json()).error.code];
        },
      ),
    );
    expect(refusals).toEqual(refusals.map(() => [404, "IDENTITY_NOT_FOUND"]));
    await setStatus("activate");
    expect((await projects.add(ada, project, ben.id)).status).toBe(200);
    await setStatus("deactivate");
    expect(await projects.people(ada, project)).toEqual(["Ada", "Ben"]);
    await setStatus("activate");
    const returned = await client.issueKey(ben.id, "Ben's new key", everyCapability);
    expect(await projects.projectNames(returned)).toContain("Acquisition");
  });

  test("PRJ-005: a page in a closed project goes only to a person who enters it, and an agent outside gets no work from it", async () => {
    const project = await projects.createProject(ada, "Acquisition");
    const target = await projects.fill(ada.key, project);
    const transfer = (ownerPrincipalId: string) =>
      client.api(
        client.administrator,
        "PUT",
        `/api/v1/artifacts/${target.artifactId}/owner?projectId=${project}`,
        {expectedCurrentVersionId: target.versionId, ownerPrincipalId},
      );
    expect((await transfer(ben.id)).status).toBe(404);
    await projects.add(ada, project, ben.id);
    expect((await transfer(ben.id)).status).toBe(200);

    const service = await client.issueKey(null, "Agent");
    const sent = await client.api(ada, "POST", `/api/v1/agent-dispatches?projectId=${project}`, {
      agentId: await projects.registerAgent(service),
      threadIds: [target.threadId],
    });
    expect(sent.status).toBe(422);
    expect(errorSchema.parse(await sent.json()).error.code).toBe("INVALID_DISPATCH");
  });

  test("PRJ-005: the queued work of a project that closes does not reach an agent outside the list", async () => {
    const project = await projects.createProject(ada, "Handbook", "open");
    const page = await projects.publish(ada.key, project, "Welcome");
    const thread = z.object({thread: z.object({id: z.string()}).loose()}).loose().parse(
      await (await client.api(
        ada,
        "POST",
        `/api/v1/artifacts/${page.artifactId}/versions/${page.versionId}/comments?projectId=${project}`,
        {body: "Make the title larger."},
      )).json(),
    );
    const service = await client.issueKey(null, "Agent");
    const agentId = await projects.registerAgent(service);
    const sent = await client.api(ada, "POST", `/api/v1/agent-dispatches?projectId=${project}`, {
      agentId,
      threadIds: [thread.thread.id],
    });
    expect(sent.status).toBe(201);
    await projects.setAccess(ada, project, "closed");
    const claim = () => client.api(service, "POST", `/api/v1/agents/${agentId}/claims`);
    expect((await claim()).status).toBe(204);
    await projects.setAccess(ada, project, "open");
    expect((await claim()).status).toBe(200);
  });

  /** Fail when a tool that names a project is not in the list of these tests. */
  async function expectEachProjectTool(covered: readonly string[]): Promise<void> {
    const response = await fetch(new URL("/mcp", server.baseUrl), {
      body: JSON.stringify({id: 1, jsonrpc: "2.0", method: "tools/list", params: {}}),
      headers: {
        Accept: "application/json, text/event-stream",
        Authorization: `Bearer ${ben.key.token}`,
        "Content-Type": "application/json",
      },
      method: "POST",
    });
    const event = (await response.text()).split("\n").find((line) => line.startsWith("data: "));
    const {tools} = toolListSchema.parse(JSON.parse(event?.slice("data: ".length) ?? "")).result;
    expect(covered.toSorted()).toEqual(
      tools.filter(({inputSchema}) => JSON.stringify(inputSchema).includes('"projectId"'))
        .map(({name}) => name)
        .toSorted(),
    );
  }

  async function answers(
    actor: Actor,
    requests: readonly ProjectRequest[],
    target: ProjectTarget,
  ) {
    return Promise.all(requests.map(async ([method, route, body]) => {
      const {body: text, status} = await observe(await client.api(actor, method, route, body));
      return {
        body: withoutTarget(text, target),
        route: `${method} ${withoutTarget(route, target)}`,
        status,
      };
    }));
  }

  async function toolAnswers(
    actor: KeyActor,
    requests: readonly ProjectToolCall[],
    target: ProjectTarget,
  ) {
    return Promise.all(requests.map(async ([tool, input]) => {
      const {isError, structured} = await client.mcp(actor, tool, input);
      return {answer: withoutTarget(JSON.stringify(structured), target), isError, tool};
    }));
  }
});
