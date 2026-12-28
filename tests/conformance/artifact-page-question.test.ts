import {DatabaseSync} from "node:sqlite";
import path from "node:path";

import {afterEach, beforeEach, describe, expect, test} from "vitest";
import {z} from "zod";

import {agentListSchema} from "../support/agent-dispatch.js";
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

const sentSchema = z.object({id: z.string()}).strict();
const inboxSchema = z.object({
  agent: z.object({id: z.string()}).loose(),
  claimed: z.json().nullable(),
  inbox: z.array(z.json()).nullable(),
}).loose();
const questionsSchema = z.object({
  questions: z.array(z.object({
    answer: z.object({text: z.string(), value: z.json()}).strict().nullable(),
    createdAt: z.iso.datetime(),
    id: z.string(),
    reference: z.string().nullable(),
    state: z.string(),
    text: z.string(),
  }).strict()),
}).strict();
const agentsSchema = z.object({
  agents: z.array(z.object({displayName: z.string(), id: z.string()}).loose()),
}).strict();
const text = "Which price is the lowest?";
const schema = {
  properties: {price: {type: "number"}},
  required: ["price"],
  type: "object",
};

const refusal = async (response: Response) =>
  [response.status, errorSchema.parse(await response.json()).error.code];

describe("questions of a page to an agent", () => {
  let installation: TestInstallation;
  let server: RunningTestServer;
  let client: RestrictedAccessClient;
  let ada: KeyActor;
  /** The key of Ben is also the key of the agent of Ben. */
  let ben: KeyActor;
  let cyd: KeyActor;
  let artifact: TestArtifact;
  let page: BrowserActor;

  beforeEach(async () => {
    installation = await createTestInstallation();
    server = await startTestServer(installation);
    client = await RestrictedAccessClient.start(server, installation);
    ada = await client.member("Ada", "ada@example.test");
    ben = await client.member("Ben", "ben@example.test");
    cyd = await client.member("Cyd", "cyd@example.test");
    ({artifact} = await client.publish(ada, installation, "List", "account_required"));
    page = browser(ben);
    await declare({questions: {}});
  });

  afterEach(async () => {
    await server.stop();
    await removeTestInstallation(installation);
  });

  const route = (suffix: string) => `/api/v1/artifacts/${artifact.id}${suffix}`;
  const ask = (
    actor: Actor,
    question: RequestBody,
    idempotencyKey: string = crypto.randomUUID(),
  ) =>
    client.api(actor, "POST", route("/page-questions"), {
      schema: null,
      text,
      versionId: artifact.currentVersionId,
      ...question,
    }, {idempotencyKey});
  const declare = async (capabilities: RequestBody) => {
    const response = await client.api(ada, "PUT", route("/runtime"), {
      declaration: {capabilities, version: 2},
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
  const questions = async (actor: Actor) =>
    questionsSchema.parse(
      await (await client.api(actor, "GET", route("/page-questions"))).json(),
    ).questions;
  const inbox = async (actor: KeyActor, call: Parameters<typeof client.mcp>[2]) =>
    inboxSchema.parse((await client.mcp(actor, "dispatch_inbox", call)).structured);
  const inboxProblem = async (actor: KeyActor, call: Parameters<typeof client.mcp>[2]) =>
    JSON.stringify(await client.mcp(actor, "dispatch_inbox", call));

  test("RTM-038: the text and the schema of a question reach the agent without invisible characters", async () => {
    await accept(page);
    const {agent} = await inbox(ben, {operation: "list"});
    const hidden = "\u00AD\u2063\u{E0041}";
    const sent = await ask(page, {
      agentId: agent.id,
      schema: {...schema, description: `A price${hidden}`},
      text: `${text}${hidden} 👩‍🔬`,
    });
    expect(sent.status).toBe(201);
    const {claimed} = await inbox(ben, {operation: "claim"});
    expect(claimed).toMatchObject({
      schema: {...schema, description: "A price"},
      text: `${text} 👩‍🔬`,
    });
    expect(JSON.stringify(claimed)).not.toMatch(/[\u00AD\u2063\u{E0041}]/u);
  });

  test("RTM-022: the agent of a person answers with text or JSON, a repeated request sends no second question, and the person can cancel", async () => {
    await accept(page);
    const {agent} = await inbox(ben, {operation: "list"});
    const key = crypto.randomUUID();
    const first = await ask(page, {agentId: agent.id, reference: "row-1", schema}, key);
    expect(first.status).toBe(201);
    const {id: questionId} = sentSchema.parse(await first.json());
    expect(sentSchema.parse(await (await ask(page, {agentId: agent.id, reference: "row-1", schema}, key)).json()))
      .toEqual({id: questionId});
    expect(await questions(page)).toMatchObject([{
      answer: null,
      id: questionId,
      reference: "row-1",
      state: "waiting",
      text,
    }]);

    expect((await inbox(ben, {operation: "list"})).inbox)
      .toMatchObject([{id: questionId, kind: "page_question", senderDisplayName: "Ben"}]);
    const {claimed} = await inbox(ben, {operation: "claim"});
    expect(JSON.stringify(claimed)).not.toContain("row-1");
    expect(claimed).toMatchObject({
      artifactId: artifact.id,
      dispatchId: questionId,
      kind: "page_question",
      notice: expect.stringContaining("Only answer the question"),
      schema,
      text,
    });
    expect(await questions(page)).toMatchObject([{state: "reading"}]);
    expect(await inboxProblem(ben, {dispatchId: questionId, operation: "answer", text: "3"}))
      .toContain("does not match the schema");
    await inbox(ben, {dispatchId: questionId, operation: "answer", text: '{"price": 3}'});
    expect(await questions(page)).toMatchObject([
      {answer: {text: '{"price": 3}', value: {price: 3}}, state: "answered"},
    ]);
    expect(await inboxProblem(ben, {dispatchId: questionId, operation: "answer", text: '{"price": 4}'}))
      .toContain("takes no answer now");

    // The agent can report the delivery first, so that it has more time.
    const second = sentSchema.parse(await (await ask(page, {agentId: agent.id})).json());
    await inbox(ben, {operation: "claim"});
    await inbox(ben, {dispatchId: second.id, operation: "delivered"});
    expect(await questions(page)).toMatchObject([{state: "answered"}, {state: "reading"}]);
    await inbox(ben, {dispatchId: second.id, operation: "answer", text: "Rice"});
    expect((await questions(page))[1]).toMatchObject({
      answer: {text: "Rice", value: null},
      state: "answered",
    });

    const third = sentSchema.parse(await (await ask(page, {agentId: agent.id})).json());
    const canceled = await client.api(page, "DELETE", route(`/page-questions/${third.id}`));
    expect(canceled.status).toBe(204);
    expect((await questions(page))[2]).toMatchObject({answer: null, state: "canceled"});
    expect(await inbox(ben, {operation: "claim"})).toMatchObject({claimed: null});

    const fourth = sentSchema.parse(await (await ask(page, {agentId: agent.id})).json());
    await inbox(ben, {operation: "claim"});
    await inbox(ben, {
      dispatchId: fourth.id,
      operation: "failed",
      reason: "I do not have the prices",
    });
    expect((await questions(page))[3]).toMatchObject({answer: null, state: "failed"});
  });

  test("RTM-022: a question needs the declared capability, a browser session, the consent, and a text, a schema, a version, and an agent that the server accepts", async () => {
    const {agent} = await inbox(ben, {operation: "list"});
    const agentId = agent.id;
    expect(await refusal(await ask(page, {agentId}))).toEqual([403, "CONSENT_REQUIRED"]);
    await accept(page);
    expect(await refusal(await ask(ben, {agentId}))).toEqual([403, "AUTHORIZATION_DENIED"]);
    expect((await ask(page, {agentId, text: " "})).status).toBe(400);
    expect((await ask(page, {agentId, text: "é".repeat(8_193)})).status).toBe(400);
    expect((await ask(page, {agentId, schema: {pattern: "(a+)+"}})).status).toBe(400);
    expect((await ask(page, {agentId, versionId: "ver_other"})).status).toBe(404);
    expect((await ask(page, {agentId: "agt_other"})).status).toBe(404);
    expect(await questions(page)).toEqual([]);

    const sent = await Promise.all(
      Array.from({length: 6}, async () => (await ask(page, {agentId})).status),
    );
    expect(sent.toSorted((left, right) => left - right)).toEqual([201, 201, 201, 201, 201, 429]);
    expect(await questions(page)).toHaveLength(5);
    await declare({presence: {topics: []}});
    await accept(page);
    expect(await refusal(await ask(page, {agentId}))).toEqual([404, "RUNTIME_NOT_DECLARED"]);
  });

  test("RTM-022: an agent of another person is not offered and cannot answer, and another member and an old agent leave no answer", async () => {
    await accept(page);
    const other = browser(cyd);
    await accept(other);
    const robot = await client.issueKey(null, "Robot");
    const {agent} = await inbox(ben, {operation: "list"});
    const {agent: foreign} = await inbox(cyd, {operation: "list"});
    const {agent: service} = await inbox(robot, {operation: "list"});
    const {agents} = agentsSchema.parse(
      await (await client.api(page, "GET", route("/page-questions/agents"))).json(),
    );
    expect(agents.map(({id}) => id)).toEqual([agent.id]);
    expect((await ask(page, {agentId: foreign.id})).status).toBe(404);
    // An agent with the key of a person gets no work from another person.
    const listed = agentListSchema.parse(
      await (await client.api(page, "GET", "/api/v1/agents")).json(),
    ).items.map(({id}) => id);
    expect(listed.toSorted()).toEqual([agent.id, service.id].toSorted());
    expect(await refusal(await client.api(page, "POST", "/api/v1/agent-dispatches", {
      agentId: foreign.id,
      note: null,
      threadIds: ["thr_other"],
    }, {idempotencyKey: crypto.randomUUID()}))).toEqual([404, "AGENT_NOT_FOUND"]);
    expect((await ask(page, {agentId: service.id})).status).toBe(404);

    const {id: questionId} = sentSchema.parse(await (await ask(page, {agentId: agent.id})).json());
    expect(await questions(other)).toEqual([]);
    expect((await client.api(other, "DELETE", route(`/page-questions/${questionId}`))).ok)
      .toBe(false);
    await inbox(ben, {operation: "claim"});
    expect(await inboxProblem(cyd, {dispatchId: questionId, operation: "answer", text: "No"}))
      .toContain('"isError":true');
    expect(await questions(page)).toMatchObject([{answer: null, state: "reading"}]);

    const database = new DatabaseSync(path.join(installation.dataDirectory, "artifact-server.db"));
    try {
      database.prepare("UPDATE registered_agents SET last_seen_at = ?").run("2020-01-01T00:00:00.000Z");
    } finally {
      database.close();
    }
    expect(await questions(page)).toMatchObject([{answer: null, state: "failed"}]);
  });
});
