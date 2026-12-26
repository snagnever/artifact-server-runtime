import {afterEach, beforeEach, describe, expect, test} from "vitest";
import {z} from "zod";

import {
  agentListSchema,
  agentRegistrationSchema,
  dispatchEnvelopeSchema,
  dispatchPageSchema,
} from "../support/agent-dispatch.js";
import {insertMemberSession} from "../support/member-session.js";
import {
  type Actor,
  type BrowserActor,
  errorSchema,
  type KeyActor,
  type RequestBody,
  RestrictedAccessClient,
  type TestArtifact,
} from "../support/restricted-access.js";
import {
  createTestInstallation,
  removeTestInstallation,
  type RunningTestServer,
  startTestServer,
  type TestInstallation,
} from "../support/runtime-harness.js";

const sentSchema = z.object({dispatchId: z.string()}).strict();
const inboxSchema = z.object({
  agent: z.object({id: z.string()}).loose(),
  claimed: z.json().nullable(),
  inbox: z.array(z.json()).nullable(),
}).loose();
const idempotencyKey = "page-message-idempotency";
const text = "Please publish the list again.";

const refusal = async (response: Response) =>
  [response.status, errorSchema.parse(await response.json()).error.code];

describe("messages of a page to an agent", () => {
  let installation: TestInstallation;
  let server: RunningTestServer;
  let client: RestrictedAccessClient;
  let ada: KeyActor;
  let ben: KeyActor;
  let cyd: KeyActor;
  /** The service key of an agent. */
  let robot: KeyActor;
  let artifact: TestArtifact;

  beforeEach(async () => {
    installation = await createTestInstallation();
    server = await startTestServer(installation);
    client = await RestrictedAccessClient.start(server, installation);
    ada = await client.member("Ada", "ada@example.test");
    ben = await client.member("Ben", "ben@example.test");
    cyd = await client.member("Cyd", "cyd@example.test");
    robot = await client.issueKey(null, "Robot");
    ({artifact} = await client.publish(ada, installation, "List", "account_required"));
  });

  afterEach(async () => {
    await server.stop();
    await removeTestInstallation(installation);
  });

  const route = (suffix: string) => `/api/v1/artifacts/${artifact.id}${suffix}`;
  const send = (actor: Actor, message: RequestBody) =>
    client.api(actor, "POST", route("/page-messages"), {
      text,
      versionId: artifact.currentVersionId,
      ...message,
    }, {idempotencyKey});
  const declare = async (presence: RequestBody) => {
    const response = await client.api(ada, "PUT", route("/runtime"), {
      declaration: {capabilities: {presence}, version: 2},
      expectedCurrentVersionId: artifact.currentVersionId,
    });
    expect(response.status).toBe(200);
  };
  const browser = ({memberId}: KeyActor): BrowserActor => {
    if (memberId === null) throw new Error("A service key has no person.");
    return {cookies: insertMemberSession(installation, memberId), id: memberId};
  };
  const accept = async (actor: BrowserActor) => {
    const state = z.object({declarationHash: z.string()}).loose()
      .parse(await (await client.api(actor, "GET", route("/runtime"))).json());
    const response = await client.api(actor, "PUT", route("/runtime/consent"), {
      declarationHash: state.declarationHash,
      granted: true,
    });
    expect(response.status).toBe(200);
  };
  const inbox = async (actor: KeyActor, call: Parameters<typeof client.mcp>[2]) =>
    inboxSchema.parse((await client.mcp(actor, "dispatch_inbox", call)).structured);

  test("RTM-020: a message of a page needs the declared setting, a browser session, the consent, and a text, a version, and an agent that exist", async () => {
    const {agent} = await inbox(robot, {operation: "list"});
    const page = browser(ben);
    await declare({topics: []});
    await accept(page);
    expect(await refusal(await send(page, {agentId: agent.id})))
      .toEqual([404, "RUNTIME_NOT_DECLARED"]);
    // The new setting is a new declaration, so the person answers again.
    await declare({agent: true, topics: []});
    expect(await refusal(await send(page, {agentId: agent.id})))
      .toEqual([403, "CONSENT_REQUIRED"]);
    await accept(page);
    expect(await refusal(await send(ben, {agentId: agent.id})))
      .toEqual([403, "AUTHORIZATION_DENIED"]);
    expect((await send(page, {agentId: agent.id, text: " "})).status).toBe(400);
    expect((await send(page, {agentId: agent.id, text: "x".repeat(2_001)})).status).toBe(400);
    expect((await send(page, {agentId: agent.id, versionId: "ver_other"})).status).toBe(404);
    expect((await send(page, {agentId: "agt_other"})).status).toBe(404);
    expect((await inbox(robot, {operation: "list"})).inbox).toEqual([]);
  });

  test("RTM-020: an agent gets the message of a page one time from its mailbox, and only the sender and the agent can read it", async () => {
    const {agent} = await inbox(robot, {operation: "list"});
    const page = browser(ben);
    await declare({agent: true});
    await accept(page);
    const first = await send(page, {agentId: agent.id});
    expect(first.status).toBe(201);
    const {dispatchId} = sentSchema.parse(await first.json());
    const again = await send(page, {agentId: agent.id});
    expect([again.status, sentSchema.parse(await again.json())]).toEqual([200, {dispatchId}]);
    expect(await refusal(await send(page, {agentId: agent.id, text: "Other"})))
      .toEqual([409, "IDEMPOTENCY_CONFLICT"]);

    const dispatchRoute = `/api/v1/agent-dispatches/${dispatchId}`;
    expect((await client.api(cyd, "GET", dispatchRoute)).status).toBe(404);
    expect((await client.api(browser(cyd), "POST", `${dispatchRoute}/cancel`)).status).toBe(404);
    const {dispatch} = dispatchEnvelopeSchema.parse(
      await (await client.api(page, "GET", dispatchRoute)).json(),
    );
    expect(dispatch.content).toMatchObject({artifactId: artifact.id, text, versionNumber: 1});
    // Review lists the sent comments, and a page message has none.
    expect(dispatchPageSchema.parse(
      await (await client.api(page, "GET", "/api/v1/agent-dispatches")).json(),
    ).items).toEqual([]);

    expect((await inbox(robot, {operation: "list"})).inbox).toEqual([{
      artifactId: artifact.id,
      createdAt: dispatch.createdAt,
      id: dispatchId,
      kind: "page_message",
      senderDisplayName: "Ben",
    }]);
    const {claimed} = await inbox(robot, {operation: "claim"});
    expect(claimed).toMatchObject({
      artifactId: artifact.id,
      dispatchId,
      kind: "page_message",
      senderDisplayName: "Ben",
      text,
      versionId: artifact.currentVersionId,
    });
    expect(claimed).toHaveProperty("notice");
    await inbox(robot, {dispatchId, operation: "delivered"});
    // A page message has no threads, so its delivery leaves the agent idle.
    expect(dispatchEnvelopeSchema.parse(
      await (await client.api(page, "GET", dispatchRoute)).json(),
    ).dispatch).toMatchObject({addressedAt: expect.any(String), state: "addressed"});
    expect(agentListSchema.parse(
      await (await client.api(robot, "GET", "/api/v1/agents")).json(),
    ).items).toMatchObject([{activeDispatchId: null, id: agent.id}]);
    expect(await inbox(robot, {operation: "claim"})).toMatchObject({claimed: null});
  });

  test("RTM-020: a bridge that knows only comments gets the complete message as the note, and the deletion of the artifact deletes the message", async () => {
    const {agent} = agentRegistrationSchema.parse(
      await (await client.api(robot, "POST", "/api/v1/agents", {
        agentSessionId: null,
        connectionKey: "page-message-bridge",
        displayName: "Bridge",
        kind: "pi",
        workingDirectory: "/work",
      })).json(),
    );
    const page = browser(ben);
    await declare({agent: true});
    await accept(page);
    const hidden = `${text}\u202E\u200B`;
    const {dispatchId} = sentSchema.parse(
      await (await send(page, {agentId: agent.id, text: hidden})).json(),
    );
    const {dispatch} = dispatchEnvelopeSchema.parse(
      await (await client.api(robot, "POST", `/api/v1/agents/${agent.id}/claims`)).json(),
    );
    expect(dispatch).toMatchObject({id: dispatchId, threadIds: []});
    expect(dispatch.note).toContain("Ben sent a message from a page.");
    expect(dispatch.note).toContain(artifact.id);
    expect(dispatch.note?.endsWith(`\n${text}`)).toBe(true);

    const removed = await client.api(ada, "DELETE", route(""), {
      expectedCurrentVersionId: artifact.currentVersionId,
    });
    expect(removed.ok).toBe(true);
    expect((await client.api(page, "GET", `/api/v1/agent-dispatches/${dispatchId}`)).status)
      .toBe(404);
  });
});
