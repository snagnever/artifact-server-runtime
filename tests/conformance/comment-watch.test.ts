import {afterEach, beforeEach, describe, expect, test} from "vitest";
import {z} from "zod";

import {dispatchCreationSchema, MutableClock} from "../support/agent-dispatch.js";
import {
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

const publishedSchema = z.object({
  artifact: z.object({currentVersionId: z.string(), id: z.string()}).loose(),
}).loose();
const threadSchema = z.object({thread: z.object({id: z.string()}).loose()}).loose();
const replySchema = z.object({reply: z.object({id: z.string()}).loose()}).loose();
const threadPageSchema = z.object({
  items: z.array(z.object({id: z.string(), state: z.string()}).loose()),
}).loose();
const noticeSchema = z.object({
  artifactId: z.string(),
  comments: z.array(z.object({
    replyId: z.string().nullable(),
    threadId: z.string(),
  }).loose()),
  dispatchId: z.string().startsWith("ntc_"),
  kind: z.literal("comment_notice"),
  message: z.string(),
  moreComments: z.boolean(),
}).loose();
const inboxSchema = z.object({
  agent: z.object({id: z.string()}).loose(),
  claimed: z.union([
    noticeSchema,
    z.object({dispatchId: z.string(), kind: z.literal("dispatch")}).loose(),
  ]).nullable(),
  inbox: z.array(z.object({kind: z.string()}).loose()).nullable(),
  report: z.object({dispatchId: z.string(), state: z.string()}).nullable(),
}).loose();

const minute = 60_000;

describe("comment watch", () => {
  let clock: MutableClock;
  let installation: TestInstallation;
  let server: RunningTestServer;
  let client: RestrictedAccessClient;
  let ana: KeyActor;
  let agent: KeyActor;
  let artifactId: string;
  let versionId: string;

  beforeEach(async () => {
    clock = new MutableClock();
    installation = await createTestInstallation();
    server = await startTestServer(installation, {clock});
    client = await RestrictedAccessClient.start(server, installation);
    ana = await client.member("Ana", "ana@example.com");
    agent = await client.issueKey(null, "Review agent");
    const {artifact} = publishedSchema.parse(await call(ana, "artifact_publish_text", {
      files: [{path: "index.html", text: "<!doctype html><title>Report</title>"}],
      idempotencyKey: crypto.randomUUID(),
      name: "Report",
    }));
    artifactId = artifact.id;
    versionId = artifact.currentVersionId;
  });

  afterEach(async () => {
    await server.stop();
    await removeTestInstallation(installation);
  });

  const call = async (actor: KeyActor, tool: string, input: RequestBody) => {
    const answer = await client.mcp(actor, tool, input);
    if (answer.isError) throw new Error(`${tool}: ${JSON.stringify(answer.structured)}`);
    return answer.structured;
  };
  const refusal = async (actor: KeyActor, tool: string, input: RequestBody) => {
    const {isError, structured} = await client.mcp(actor, tool, input);
    expect(isError).toBe(true);
    return errorSchema.parse(structured).error.code;
  };
  const watch = () => call(agent, "artifact_watch", {artifactId});
  const inbox = async (input: RequestBody) =>
    inboxSchema.parse(await call(agent, "dispatch_inbox", input));
  const claimed = async () => (await inbox({operation: "claim"})).claimed;
  const claimNotice = async () => noticeSchema.parse(await claimed());
  const comment = async (actor: KeyActor, body: string) => {
    clock.advance(1);
    return threadSchema.parse(await call(actor, "comment_create", {
      artifactId,
      body,
      idempotencyKey: crypto.randomUUID(),
      versionId,
    })).thread.id;
  };
  const reply = async (actor: KeyActor, threadId: string) => {
    clock.advance(1);
    return replySchema.parse(await call(actor, "comment_reply", {
      artifactId,
      body: "I agree.",
      idempotencyKey: crypto.randomUUID(),
      threadId,
    })).reply.id;
  };

  test("AGT-008-B: a comment and a reply arrive in one notice that a report ends, and the threads stay open", async () => {
    const existing = await comment(ana, "Before the subscription");
    expect(await watch()).toEqual({artifactId, watching: true});
    expect(await watch()).toEqual({artifactId, watching: true});
    expect((await inbox({operation: "list"})).inbox).toEqual([]);

    const threadId = await comment(ana, "The total is wrong.");
    const replyId = await reply(ana, existing);
    expect((await inbox({operation: "list"})).inbox).toMatchObject([
      {artifactId, commentCount: 2, kind: "comment_notice", moreComments: false},
    ]);
    const notice = await claimNotice();
    expect(notice).toMatchObject({
      artifactId,
      comments: [
        {replyId: null, threadId},
        {replyId, threadId: existing},
      ],
      moreComments: false,
    });
    expect(notice.message).toContain(notice.dispatchId);
    expect(notice.message).not.toContain("The total is wrong.");
    const {agent: mailbox, report} = await inbox({
      dispatchId: notice.dispatchId,
      operation: "delivered",
    });
    expect(report).toEqual({dispatchId: notice.dispatchId, state: "delivered"});
    expect(await claimed()).toBeNull();
    expect(await refusal(agent, "dispatch_inbox", {
      dispatchId: notice.dispatchId,
      operation: "delivered",
    })).toBe("DISPATCH_NOT_FOUND");
    const threads = threadPageSchema.parse(await call(ana, "comment_list", {artifactId}));
    expect(threads.items.map(({id, state}) => [id, state]))
      .toEqual([[threadId, "open"], [existing, "open"]]);

    // A dispatch that a person sends comes first, and one claim waits for the
    // report of the other.
    await comment(ana, "One more thing");
    const sent = await client.api(client.administrator, "POST", "/api/v1/agent-dispatches", {
      agentId: mailbox.id,
      note: null,
      threadIds: [threadId],
    });
    const {dispatch} = dispatchCreationSchema.parse(await sent.json());
    expect((await inbox({operation: "list"})).inbox)
      .toMatchObject([{kind: "dispatch"}, {kind: "comment_notice"}]);
    expect(await claimed()).toMatchObject({dispatchId: dispatch.id, kind: "dispatch"});
    expect(await claimed()).toBeNull();
    await inbox({dispatchId: dispatch.id, operation: "delivered"});
    const last = await claimNotice();
    expect(await inbox({
      dispatchId: last.dispatchId,
      operation: "failed",
      reason: "The agent stops.",
    })).toMatchObject({report: {state: "failed"}});

    expect(await call(agent, "artifact_unwatch", {artifactId}))
      .toEqual({artifactId, watching: false});
    await comment(ana, "After the subscription");
    expect(await claimed()).toBeNull();
  });

  test("AGT-008-F: lost access and own comments give no notice, and an expired claim returns the notice once", async () => {
    await watch();
    await comment(agent, "My own comment");
    expect(await claimed()).toBeNull();

    const threadId = await comment(ana, "The first comment");
    const first = await claimNotice();
    expect(await claimed()).toBeNull();
    clock.advance(5 * minute + 1);
    const again = await claimNotice();
    expect(again.comments).toMatchObject([{threadId}]);
    expect(again.dispatchId).not.toBe(first.dispatchId);
    expect(await claimed()).toBeNull();
    expect(await refusal(agent, "dispatch_inbox", {
      dispatchId: first.dispatchId,
      operation: "delivered",
    })).toBe("DISPATCH_NOT_FOUND");
    await inbox({dispatchId: again.dispatchId, operation: "delivered"});

    // One comment waits, and one comes after the agent loses access.
    const setAccess = (accessSetting: string) =>
      call(ana, "artifact_set_visibility", {
        accessSetting,
        artifactId,
        expectedCurrentVersionId: versionId,
        idempotencyKey: crypto.randomUUID(),
      });
    await comment(ana, "This comment waits");
    await setAccess("restricted");
    await comment(ana, "This comment comes later");
    expect((await inbox({operation: "list"})).inbox).toEqual([]);
    expect(await claimed()).toBeNull();
    expect(await refusal(agent, "artifact_watch", {artifactId}))
      .toBe("ARTIFACT_NOT_FOUND");
    await setAccess("account_required");
    await comment(ana, "The agent can read this comment again");
    expect(await claimed()).toBeNull();

    // Without the capability of an agent, a key of a member has no mailbox.
    const anaReader = await client.issueKey(ana.memberId, "Reader", ["artifact:read"]);
    expect(await refusal(anaReader, "artifact_watch", {artifactId})).toBe("AUTHORIZATION_DENIED");
    const reader = await client.issueKey(null, "Reader", ["artifact:read"]);
    expect(await refusal(reader, "artifact_watch", {artifactId})).toBe("AUTHORIZATION_DENIED");
  });
});
