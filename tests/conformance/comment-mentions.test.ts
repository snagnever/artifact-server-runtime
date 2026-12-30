import {afterEach, beforeEach, describe, expect, test} from "vitest";
import {z} from "zod";

import {MutableClock} from "../support/agent-dispatch.js";
import {
  ClosedProjectClient,
  type Person,
  type PublishedPage,
} from "../support/closed-project.js";
import {
  type Actor,
  errorSchema,
  type KeyActor,
  type RequestBody,
} from "../support/restricted-access.js";
import {
  createTestInstallation,
  removeTestInstallation,
  type RunningTestServer,
  startTestServer,
  type TestInstallation,
} from "../support/runtime-harness.js";

const threadSchema = z.object({
  replayed: z.boolean(),
  thread: z.object({id: z.string()}).loose(),
});
const replySchema = z.object({reply: z.object({id: z.string()}).loose()}).loose();
const threadPageSchema = z.object({
  items: z.array(z.object({id: z.string(), state: z.string()}).loose()),
}).loose();
const ownMentionsSchema = z.object({
  items: z.array(z.object({
    artifactId: z.string(),
    artifactName: z.string(),
    authorId: z.string(),
    authorName: z.string(),
    body: z.string(),
    commentId: z.string(),
    createdAt: z.string(),
    label: z.string(),
    projectId: z.string(),
    readAt: z.string().nullable(),
    reason: z.enum(["mention", "reply"]),
    threadId: z.string(),
    versionId: z.string(),
  }).strict()),
  unread: z.number(),
}).strict();
const artifactMentionsSchema = z.object({
  mentions: z.array(z.object({
    agent: z.object({
      displayName: z.string().nullable(),
      state: z.string(),
    }).strict().nullable(),
    commentId: z.string(),
    kind: z.string(),
    label: z.string(),
    target: z.string(),
    threadId: z.string(),
  }).strict()),
}).strict();
const candidatesSchema = z.object({
  agents: z.array(z.object({
    connectedAgent: z.string().nullable(),
    name: z.string(),
  }).strict()),
  members: z.array(z.object({
    email: z.string(),
    memberId: z.string(),
    name: z.string(),
  }).strict()),
}).strict();
const inboxSchema = z.object({
  agent: z.object({id: z.string()}).loose(),
  claimed: z.object({dispatchId: z.string(), kind: z.string()}).loose().nullable(),
  inbox: z.array(z.object({kind: z.string()}).loose()).nullable(),
}).loose();
const claimedDispatchSchema = z.object({
  dispatch: z.object({
    content: z.object({kind: z.string()}).loose(),
    note: z.string(),
  }).loose(),
}).loose();
const agentSchema = z.object({agent: z.object({id: z.string()}).loose()}).loose();

const minute = 60_000;
const member = ({id}: Person) => ({kind: "member", memberId: id});
const claude = {kind: "agent", name: "claude"} as const;
const anyAgent = {kind: "agent", name: "agent"} as const;

describe("mentions in comments", () => {
  let clock: MutableClock;
  let installation: TestInstallation;
  let server: RunningTestServer;
  let people: ClosedProjectClient;
  let ana: Person;
  let bruno: Person;
  let carla: Person;
  let service: KeyActor;
  let projectId: string;
  let page: PublishedPage;

  beforeEach(async () => {
    clock = new MutableClock();
    installation = await createTestInstallation();
    server = await startTestServer(installation, {clock});
    people = await ClosedProjectClient.start(server, installation);
    [ana, bruno, carla] = [
      await people.person("Ana"),
      await people.person("Bruno"),
      await people.person("Carla"),
    ];
    service = await people.client.issueKey(null, "Review key");
    projectId = await people.createProject(ana, "Launch");
    await people.add(ana, projectId, bruno.id);
    page = await people.publish(ana.key, projectId, "Report");
  });

  afterEach(async () => {
    await server.stop();
    await removeTestInstallation(installation);
  });

  const inProject = (route: string) =>
    `/api/v1/artifacts/${page.artifactId}${route}?projectId=${projectId}`;
  const send = async <Output>(
    schema: z.ZodType<Output>,
    actor: Actor,
    method: string,
    route: string,
    body?: RequestBody,
    idempotencyKey: string = crypto.randomUUID(),
  ): Promise<Output> => {
    const answer = await people.client.api(actor, method, route, body, {idempotencyKey});
    if (!answer.ok) throw new Error(`${route}: ${answer.status} ${await answer.text()}`);
    return schema.parse(await answer.json());
  };
  const refusal = async (
    actor: Actor,
    method: string,
    route: string,
    body: RequestBody,
  ) => {
    const answer = await people.client.api(actor, method, route, body);
    return [answer.status, errorSchema.parse(await answer.json()).error.code];
  };
  const threadsRoute = () => inProject(`/versions/${page.versionId}/comments`);
  const comment = async (
    actor: Actor,
    body: string,
    mentions: RequestBody[string][],
    idempotencyKey?: string,
  ) => {
    clock.advance(1);
    return (await send(
      threadSchema,
      actor,
      "POST",
      threadsRoute(),
      {body, mentions},
      idempotencyKey,
    )).thread.id;
  };
  const reply = async (
    actor: Actor,
    threadId: string,
    body: string,
    mentions: RequestBody[string][],
  ) => {
    clock.advance(1);
    return (await send(
      replySchema,
      actor,
      "POST",
      inProject(`/comments/${threadId}/replies`),
      {body, mentions},
    )).reply.id;
  };
  const own = (person: Actor) =>
    send(ownMentionsSchema, person, "GET", "/api/v1/mentions");
  const states = async () =>
    (await send(artifactMentionsSchema, ana, "GET", inProject("/comment-mentions")))
      .mentions.map(({agent, target}) => [target, agent]);
  const candidates = (actor: Actor, text = "") =>
    send(candidatesSchema, actor, "POST", inProject("/comment-mentions/find"), {text});
  const inbox = async (actor: KeyActor, input: RequestBody) => {
    const answer = await people.client.mcp(actor, "dispatch_inbox", input);
    if (answer.isError) throw new Error(JSON.stringify(answer.structured));
    return inboxSchema.parse(answer.structured);
  };
  const claim = async (actor: KeyActor, agentName: string) =>
    (await inbox(actor, {agentName, operation: "claim"})).claimed;
  const nudge = async (actor: KeyActor) =>
    (await people.client.mcpTexts(actor, "project_list", {})).at(-1) ?? "";

  test("CMT-024-B: a comment that mentions @claude waits, tells Claude on its next tool call, and reaches it with the text, the passage, and the thread, which stays open", async () => {
    expect(await nudge(ana.key)).not.toContain("mentions");
    clock.advance(1);
    const {thread} = await send(threadSchema, ana, "POST", threadsRoute(), {
      anchor: {originalText: "Total: 12"},
      body: "The total is wrong. @Claude, correct it.",
      mentions: [claude],
      path: "index.html",
    });
    expect(await states()).toEqual([["claude", {displayName: null, state: "waiting"}]]);
    expect(await nudge(ana.key)).toContain(
      'A comment mentions @claude and waits for that agent. If you are Claude, call dispatch_inbox {"operation": "claim", "agentName": "Claude"}',
    );

    expect((await candidates(ana)).agents).toEqual([
      {connectedAgent: null, name: "agent"},
      {connectedAgent: null, name: "claude"},
      {connectedAgent: null, name: "codex"},
      {connectedAgent: null, name: "opencode"},
      {connectedAgent: null, name: "pi"},
    ]);
    // The same key can belong to another product, which does not get the comment.
    expect(await claim(ana.key, "Codex")).toBeNull();
    expect(await nudge(ana.key)).not.toContain("mentions");
    const listed = await inbox(ana.key, {agentName: "Claude Code", operation: "list"});
    expect(listed.inbox).toEqual([expect.objectContaining({
      artifactId: page.artifactId,
      kind: "comment_mention",
      mentions: "claude",
      senderDisplayName: "Ana",
      threadId: thread.id,
    })]);
    expect((await candidates(ana, "cla")).agents)
      .toEqual([{connectedAgent: "Claude Code", name: "claude"}]);

    const claimed = await claim(ana.key, "Claude Code");
    expect(claimed).toMatchObject({
      artifactId: page.artifactId,
      kind: "comment_mention",
      path: "index.html",
      replyId: null,
      senderDisplayName: "Ana",
      text: "The total is wrong. @Claude, correct it.",
      threadId: thread.id,
      versionId: page.versionId,
    });
    const {message} = z.object({message: z.string()}).loose().parse(claimed);
    expect(message).toContain(`Comment thread: ${thread.id}.`);
    expect(message).toContain("Selected text: Total: 12");
    expect(message).toContain("comment_reply");
    expect(await states())
      .toEqual([["claude", {displayName: "Claude Code", state: "claimed"}]]);
    await inbox(ana.key, {dispatchId: claimed?.dispatchId ?? "", operation: "delivered"});
    expect(await states())
      .toEqual([["claude", {displayName: "Claude Code", state: "delivered"}]]);
    expect(await claim(ana.key, "Claude Code")).toBeNull();
    const {items} = await send(threadPageSchema, ana, "GET", inProject("/comments"));
    expect(items).toMatchObject([{id: thread.id, state: "open"}]);

    // A reply mentions each agent, and a bridge gets the comment as its note.
    const replyId = await reply(ana, thread.id, "Thanks, @agent. One more point.", [anyAgent]);
    const {agent} = await send(agentSchema, ana.key, "POST", "/api/v1/agents", {
      displayName: "Workspace",
      kind: "opencode",
      workingDirectory: "/tmp/work",
    });
    const {dispatch} = await send(
      claimedDispatchSchema,
      ana.key,
      "POST",
      `/api/v1/agents/${agent.id}/claims?wait=0`,
    );
    expect(dispatch.content).toMatchObject({kind: "comment_mention", replyId});
    expect(dispatch.note).toContain(`${thread.id}, reply ${replyId}`);
    expect(dispatch.note).toContain("Thanks, @agent.");
  });

  test("CMT-033-B: the reply of an agent answers a mention that the agent read without its inbox", async () => {
    const thread = await comment(ana, "@claude, check the total.", [claude]);
    await reply(ana, thread, "It is on page 2.", []);
    expect(await states()).toEqual([["claude", {displayName: null, state: "waiting"}]]);
    await reply(ana.key, thread, "The total is 14 now.", []);
    expect(await states()).toEqual([["claude", {displayName: null, state: "answered"}]]);
    expect(await nudge(ana.key)).not.toContain("mentions");
    expect((await inbox(ana.key, {agentName: "Claude", operation: "list"})).inbox).toEqual([]);
    expect(await claim(ana.key, "Claude")).toBeNull();

    // A new mention in the same conversation waits.
    await reply(ana, thread, "And the date, @claude?", [claude]);
    expect(await states()).toContainEqual(["claude", {displayName: null, state: "waiting"}]);
    const claimed = await claim(ana.key, "Claude");
    expect(claimed).toMatchObject({threadId: thread});
    const {message} = z.object({message: z.string()}).loose().parse(claimed);
    expect(message).toContain(`Use projectId ${projectId} in each tool call`);
    // The agent writes its name in each call, also in a report.
    await inbox(ana.key, {
      agentName: "Claude",
      dispatchId: claimed?.dispatchId ?? "",
      operation: "delivered",
    });
    expect(await states()).toContainEqual(["claude", {displayName: "Claude", state: "delivered"}]);
  });

  test("CMT-033-F: a mention of two agents and a reply of a person still wait", async () => {
    const thread = await comment(ana, "@claude and @codex, check the total.", [
      claude,
      {kind: "agent", name: "codex"},
    ]);
    await reply(ana.key, thread, "The total is 14 now.", []);
    await reply(bruno, thread, "Thanks.", []);
    expect((await states()).map(([, agent]) => agent)).toEqual([
      {displayName: null, state: "waiting"},
      {displayName: null, state: "waiting"},
    ]);
    expect(await claim(ana.key, "Codex")).toMatchObject({threadId: thread});
  });

  test("CMT-024-F: an agent gets no mention from another person for a personal key, no text without the name, no old, resolved, or hidden comment, and no agent mentions an agent", async () => {
    await comment(ana, "@claude, look here.", [claude]);
    // The key of Bruno is an agent of Bruno, so Ana cannot give it work.
    expect(await nudge(bruno.key)).not.toContain("mentions");
    expect(await claim(bruno.key, "Claude")).toBeNull();
    // A service key does not enter a closed project.
    expect(await claim(service, "Claude")).toBeNull();
    await people.setAccess(ana, projectId, "open");
    expect(await claim(service, "Claude")).toMatchObject({kind: "comment_mention"});
    expect(await claim(ana.key, "Claude")).toBeNull();
    // An agent that stops without a report does not keep the comment.
    clock.advance(16 * minute);
    const again = await claim(ana.key, "Claude");
    expect(again).toMatchObject({kind: "comment_mention"});
    await inbox(ana.key, {
      dispatchId: again?.dispatchId ?? "",
      operation: "failed",
      reason: "The file is missing.",
    });
    expect(await states()).toEqual([["claude", {displayName: "Claude", state: "failed"}]]);
    expect(await claim(service, "Claude")).toBeNull();

    const body = "@claude and @agent, look here.";
    for (const [actor, mentions, text, expected] of [
      [ana, [claude], "Look here.", [422, "INVALID_COMMENT"]],
      [ana, [claude], "Write to me@claude.example", [422, "INVALID_COMMENT"]],
      [ana, [{kind: "agent", name: "chatgpt"}], "@chatgpt", [422, "INVALID_INPUT"]],
      [ana, Array.from({length: 21}, () => claude), body, [422, "INVALID_INPUT"]],
      [ana.key, [claude], body, [403, "AUTHORIZATION_DENIED"]],
    ] as const) {
      // eslint-disable-next-line no-await-in-loop
      expect(await refusal(actor, "POST", threadsRoute(), {body: text, mentions: [...mentions]}))
        .toEqual(expected);
    }
    expect((await candidates(bruno.key)).agents).toEqual([]);
    const {items} = await send(threadPageSchema, ana, "GET", inProject("/comments"));
    expect(items).toHaveLength(1);

    // The same key repeats the request and stores one mention.
    const key = crypto.randomUUID();
    const thread = await comment(ana, body, [claude, anyAgent, claude], key);
    expect(await comment(ana, body, [claude, anyAgent], key)).toBe(thread);
    expect(await states()).toHaveLength(3);
    const change = (input: RequestBody) =>
      people.client.api(ana, "PATCH", inProject(`/comments/${thread}`), input);
    expect((await change({mentions: []})).status).toBe(422);
    expect((await change({body: "@agent, look here.", mentions: [anyAgent]})).status).toBe(200);
    expect(await states()).toHaveLength(2);
    await change({state: "resolved"});
    expect(await claim(service, "Claude")).toBeNull();
    await change({state: "open"});
    clock.advance(7 * 24 * 60 * minute + 1);
    expect(await claim(service, "Claude")).toBeNull();
    expect(await states()).toContainEqual(["agent", {displayName: null, state: "expired"}]);
  });

  test("CMT-025-B: a person sees each comment that mentions them with its author and its place, and marks it as read", async () => {
    expect(await own(bruno)).toEqual({items: [], unread: 0});
    // The owner of the installation also enters a closed project. The email
    // finds a person too.
    const found = (await candidates(ana)).members;
    expect(found).toContainEqual(
      {email: "bruno@example.test", memberId: bruno.id, name: "Bruno"},
    );
    expect(found.map(({name}) => name)).not.toContain("Ana");
    expect((await candidates(ana, "BRUNO@")).members).toMatchObject([{name: "Bruno"}]);
    const threadId = await comment(ana, "@Bruno, is this final?", [member(bruno)]);
    const replyId = await reply(ana, threadId, "And the date, @bruno?", [member(bruno)]);
    const {items, unread} = await own(bruno);
    expect(unread).toBe(2);
    expect(items).toMatchObject([
      {
        artifactId: page.artifactId,
        artifactName: "Report",
        authorName: "Ana",
        body: "And the date, @bruno?",
        commentId: replyId,
        projectId,
        readAt: null,
        threadId,
        versionId: page.versionId,
      },
      {commentId: threadId, readAt: null},
    ]);
    const read = (commentId: string | null) =>
      send(ownMentionsSchema, bruno, "POST", "/api/v1/mentions/read", {commentId});
    expect((await read(replyId)).unread).toBe(1);
    expect((await read(null)).unread).toBe(0);
    expect(await states()).toEqual([[bruno.id, null], [bruno.id, null]]);
    // The author of the comment gets nothing, and neither does a third person.
    expect((await own(ana)).items).toEqual([]);
    expect((await own(carla)).items).toEqual([]);

    // An edit adds one person and removes the other.
    await people.add(ana, projectId, carla.id);
    await send(z.unknown(), ana, "PATCH", inProject(`/comments/${threadId}/replies/${replyId}`), {
      body: "And the date, @Carla?",
      mentions: [member(carla)],
    });
    expect((await own(bruno)).items).toMatchObject([{commentId: threadId}]);
    expect((await own(carla)).unread).toBe(1);
  });

  test("CMT-028-B: the author of a comment gets one notice for each reply of another person or of an agent, also after the reply changes", async () => {
    const threadId = await comment(bruno, "Is the date final?", []);
    const answerId = await reply(ana, threadId, "Yes, March 3.", []);
    const {items, unread} = await own(bruno);
    expect(unread).toBe(1);
    expect(items).toMatchObject([{
      artifactName: "Report",
      authorName: "Ana",
      body: "Yes, March 3.",
      commentId: answerId,
      readAt: null,
      reason: "reply",
      threadId,
    }]);
    // The reply names nobody, so the text of the comment shows no mention.
    expect(await states()).toEqual([]);

    // A mention of the author is the same notice and not a second one.
    const mentionedId = await reply(ana, threadId, "Or April, @Bruno?", [member(bruno)]);
    expect((await own(bruno)).items.map(({commentId, reason}) => [commentId, reason]))
      .toEqual([[mentionedId, "mention"], [answerId, "reply"]]);
    await send(z.unknown(), ana, "PATCH", inProject(`/comments/${threadId}/replies/${mentionedId}`), {
      body: "Or April?",
      mentions: [],
    });
    expect((await own(bruno)).items).toMatchObject([
      {body: "Or April?", commentId: mentionedId, reason: "reply"},
      {commentId: answerId},
    ]);
    // An agent of the author answers as an agent.
    const agentId = await reply(bruno.key, threadId, "I changed the date.", []);
    expect((await own(bruno)).items[0]).toMatchObject({commentId: agentId, reason: "reply"});
    const read = await send(ownMentionsSchema, bruno, "POST", "/api/v1/mentions/read", {commentId: null});
    expect(read.unread).toBe(0);
  });

  test("CMT-028-F: an own reply, the reply to a third person, and a reply in a hidden or deleted conversation give no notice", async () => {
    const threadId = await comment(bruno, "Is the date final?", []);
    await reply(bruno, threadId, "I mean March 3.", []);
    expect(await own(bruno)).toEqual({items: [], unread: 0});
    const answerId = await reply(ana, threadId, "Yes.", []);
    expect(await own(ana)).toEqual({items: [], unread: 0});
    expect((await own(bruno)).unread).toBe(1);
    // The key of a person belongs to an agent, which has no list.
    expect(await own(bruno.key)).toEqual({items: [], unread: 0});

    await people.remove(ana, projectId, bruno.id);
    expect(await own(bruno)).toEqual({items: [], unread: 0});
    await people.add(ana, projectId, bruno.id);
    expect((await own(bruno)).unread).toBe(1);
    const removal = await people.client.api(
      ana, "DELETE", inProject(`/comments/${threadId}/replies/${answerId}`),
    );
    expect(removal.ok).toBe(true);
    expect(await own(bruno)).toEqual({items: [], unread: 0});

    // Nobody reads the notices of an agent.
    await people.setAccess(ana, projectId, "open");
    const agentThread = await comment(service, "The total is wrong.", []);
    await reply(ana, agentThread, "Thanks.", []);
    expect(await own(service)).toEqual({items: [], unread: 0});
  });

  test("CMT-025-F: nobody outside the artifact can be mentioned or found, and lost access hides the comment", async () => {
    const attempt = (mentioned: Person, body = `@${mentioned === carla ? "Carla" : "Bruno"}?`) =>
      refusal(ana, "POST", threadsRoute(), {body, mentions: [member(mentioned)]});
    // Carla is not in the closed project.
    expect(await attempt(carla)).toEqual([422, "INVALID_COMMENT"]);
    expect((await candidates(ana, "carla")).members).toEqual([]);
    expect(await refusal(carla, "POST", inProject("/comment-mentions/find"), {text: ""}))
      .toEqual([404, "PROJECT_NOT_FOUND"]);
    expect(await attempt(ana, "@Ana?")).toEqual([422, "INVALID_COMMENT"]);
    expect(await attempt(bruno, "No name")).toEqual([422, "INVALID_COMMENT"]);
    expect(await refusal(ana, "POST", threadsRoute(), {
      body: "@Nobody",
      mentions: [{kind: "member", memberId: "unknown"}],
    })).toEqual([422, "INVALID_COMMENT"]);

    await comment(ana, "@Bruno, is this final?", [member(bruno)]);
    expect((await own(bruno)).unread).toBe(1);
    // The key of a person belongs to an agent, which does not read for them.
    expect(await own(bruno.key)).toEqual({items: [], unread: 0});
    await people.remove(ana, projectId, bruno.id);
    expect(await own(bruno)).toEqual({items: [], unread: 0});
    await people.add(ana, projectId, bruno.id);
    expect((await own(bruno)).unread).toBe(1);

    const setAccess = async (accessSetting: string) => {
      const answer = await people.client.api(ana, "PATCH", inProject("/access"), {
        accessSetting,
        expectedCurrentVersionId: page.versionId,
      });
      expect(answer.status).toBe(200);
    };
    await setAccess("restricted");
    expect(await own(bruno)).toEqual({items: [], unread: 0});
    expect(await attempt(bruno)).toEqual([422, "INVALID_COMMENT"]);
    expect((await candidates(ana, "bruno")).members).toEqual([]);
    await setAccess("account_required");
    expect((await own(bruno)).unread).toBe(1);
    const deleted = await people.client.api(ana, "DELETE", inProject(""), {
      expectedCurrentVersionId: page.versionId,
    });
    expect(deleted.status).toBe(200);
    expect(await own(bruno)).toEqual({items: [], unread: 0});
  });
});
