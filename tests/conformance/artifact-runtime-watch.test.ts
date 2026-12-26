import {afterEach, beforeEach, describe, expect, test} from "vitest";
import {z} from "zod";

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

const collections = {
  news: {read: "public", write: "member"},
  staff: {read: "manager", write: "member"},
  votes: {read: "member", write: "member"},
};
const declaration = {data: {collections, personal: true}, version: 1};
const changesSchema = z.object({
  collections: z.array(z.object({collection: z.string(), scope: z.string()}).strict())
    .nullable(),
  revision: z.number(),
}).strict();
const shared = (collection: string) => ({collection, scope: "shared"});

const pause = (milliseconds: number) =>
  new Promise((resolve) => {
    setTimeout(resolve, milliseconds);
  });

const expectRefusal = async (response: Response, status: number, code: string) => {
  expect(response.status).toBe(status);
  const text = await response.text();
  expect(text).not.toContain("collection");
  expect(errorSchema.parse(JSON.parse(text)).error.code).toBe(code);
};

describe("changes of artifact documents", () => {
  let installation: TestInstallation;
  let servers: readonly RunningTestServer[];
  let client: RestrictedAccessClient;
  let otherServer: RestrictedAccessClient;
  let owner: KeyActor;
  let member: KeyActor;
  let artifact: TestArtifact;

  beforeEach(async () => {
    installation = await createTestInstallation();
    const first = await startTestServer(installation);
    const second = await startTestServer(installation);
    servers = [first, second];
    client = await RestrictedAccessClient.start(first, installation);
    otherServer = await RestrictedAccessClient.start(second, installation);
    owner = await client.member("Ada", "ada@example.test");
    member = await client.member("Ben", "ben@example.test");
    ({artifact} = await client.publish(owner, installation, "Votes", "public_link"));
    await declare(declaration);
  });

  afterEach(async () => {
    await Promise.all(servers.map((server) => server.stop()));
    await removeTestInstallation(installation);
  });

  const send = async (actor: Actor, method: string, path: string, body?: RequestBody) => {
    const response = await client.api(
      actor,
      method,
      `/api/v1/artifacts/${artifact.id}/${path}`,
      body,
    );
    expect(response.status).toBe(200);
  };

  const declare = (next: RequestBody) =>
    send(owner, "PUT", "runtime", {
      declaration: next,
      expectedCurrentVersionId: artifact.currentVersionId,
    });

  /** Write one document through the other server. */
  const write = async (actor: KeyActor, target: string) => {
    const response = await otherServer.api(
      actor,
      "PUT",
      `/api/v1/artifacts/${artifact.id}/data/${target}`,
      {expectedRevision: 0, value: {}},
    );
    expect(response.status).toBe(200);
  };

  const changes = (actor: Actor, query: string) =>
    client.api(actor, "GET", `/api/v1/artifacts/${artifact.id}/data/changes?${query}`);

  const revisionFor = async (actor: Actor) =>
    changesSchema.parse(await (await changes(actor, "")).json()).revision;

  /** Start a request that waits, and give the server the time to receive it. */
  const wait = async (actor: Actor, seconds: number, query = "") => {
    const pending = changes(
      actor,
      `after=${await revisionFor(actor)}&wait=${seconds}${query}`,
    );
    await pause(200);
    // A promise in the result of an async function would end this wait.
    return {response: pending};
  };

  test("RTM-012: a request waits for a collection that the caller can read, also when another server writes", async () => {
    const startedAt = performance.now();
    const [waiting, asMember, manager] = await Promise.all([
      wait(member, 20),
      wait(owner, 20, "&asRole=member"),
      wait(owner, 20),
    ]);
    await write(member, "shared/staff/a");
    const managed = await manager.response;
    expect(managed.headers.get("cache-control")).toBe("private, no-store");
    expect(await managed.json()).toMatchObject({collections: [shared("staff")]});
    // A personal area ends only the wait of its own person. The lower role hid
    // the collection of the managers.
    await write(owner, "personal/drafts/a");
    expect(await (await asMember.response).json())
      .toMatchObject({collections: [{collection: "drafts", scope: "personal"}]});
    await pause(1_500);
    await write(owner, "shared/votes/a");
    const answer = changesSchema.parse(await (await waiting.response).json());
    expect(answer.collections).toEqual([shared("votes")]);
    expect(performance.now() - startedAt).toBeLessThan(15_000);

    // Without a wait, the answer comes at once and also names older changes.
    expect(await (await changes(member, "after=0")).json()).toEqual(answer);
    expect(await (await changes(owner, "after=0")).json()).toEqual({
      collections: [
        {collection: "drafts", scope: "personal"},
        shared("staff"),
        shared("votes"),
      ],
      revision: answer.revision,
    });
    expect(await (await changes(member, `after=${answer.revision}&wait=1`)).json())
      .toEqual({collections: [], revision: answer.revision});
    const invalid = await Promise.all(
      ["after=-1", "after=x", "wait=26", "wait=-1", "asRole=manager", "limit=1"]
        .map((query) => changes(member, query)),
    );
    expect(invalid.map(({status}) => status)).toEqual(invalid.map(() => 422));
  }, 40_000);

  test("RTM-012: a request that waits learns no collection after the person lost the session, the consent, or the access", async () => {
    const people = ["cyd", "dan"].map(async (name) => {
      const {memberId} = await client.member(name, `${name}@example.test`);
      if (memberId === null) throw new Error("The member has no ID.");
      const cookies = insertMemberSession(installation, memberId);
      const person: BrowserActor = {cookies, id: memberId};
      await answerConsent(person, true);
      return person;
    });
    const [cyd, dan] = await Promise.all(people);
    if (cyd === undefined || dan === undefined) throw new Error("A person is missing.");

    const [afterLogout, afterRefusal, unchanged] = await Promise.all([
      wait(cyd, 20),
      wait(dan, 20),
      wait(member, 20),
    ]);
    const loggedOut = await client.api(cyd, "POST", "/api/v1/session/logout");
    expect(loggedOut.status).toBe(204);
    await answerConsent(dan, false);
    await write(owner, "shared/votes/a");
    await expectRefusal(await afterLogout.response, 401, "AUTHENTICATION_REQUIRED");
    await expectRefusal(await afterRefusal.response, 403, "CONSENT_REQUIRED");
    expect(await (await unchanged.response).json())
      .toMatchObject({collections: [shared("votes")]});

    // A stricter declaration hides the name of the collection.
    const hidden = await wait(member, 3);
    await declare({
      data: {collections: {...collections, votes: {read: "manager", write: "member"}}},
      version: 1,
    });
    await write(owner, "shared/votes/b");
    expect(await (await hidden.response).json()).toMatchObject({collections: []});

    const restricted = await wait(member, 20);
    await send(owner, "PATCH", "access", {
      accessSetting: "restricted",
      expectedCurrentVersionId: artifact.currentVersionId,
    });
    await write(owner, "shared/news/a");
    await expectRefusal(await restricted.response, 404, "ARTIFACT_NOT_FOUND");
  }, 40_000);

  test("RTM-012: the public route names only public collections, and a server that stops ends each wait", async () => {
    const readPublicly = (query: string) =>
      fetch(new URL(
        `/api/v1/public/artifacts/${artifact.id}/data/changes?${query}`,
        client.server.baseUrl,
      ));
    await write(owner, "shared/votes/a");
    await write(owner, "shared/staff/a");
    await write(owner, "personal/drafts/a");
    await write(owner, "shared/news/a");
    const answer = await readPublicly("after=0");
    expect(answer.headers.get("cache-control")).toBe("private, no-store");
    expect(await answer.json()).toEqual({collections: [shared("news")], revision: 4});
    expect(await (await readPublicly("")).json()).toEqual({collections: [], revision: 4});
    expect((await readPublicly("after=0&wait=1")).status).toBe(422);
    const asPublic = await changes(owner, "after=0&asRole=public");
    expect(await asPublic.json()).toEqual({collections: [shared("news")], revision: 4});

    await send(owner, "PATCH", "access", {
      accessSetting: "account_required",
      expectedCurrentVersionId: artifact.currentVersionId,
    });
    await expectRefusal(await readPublicly("after=0"), 404, "ARTIFACT_NOT_FOUND");

    const waiting = await wait(member, 25);
    const startedAt = performance.now();
    await client.server.stop();
    expect(await (await waiting.response).json()).toEqual({collections: [], revision: 4});
    expect(performance.now() - startedAt).toBeLessThan(5_000);
  }, 40_000);

  const answerConsent = async (person: BrowserActor, granted: boolean) => {
    const runtime = z.object({declarationHash: z.string()}).loose().parse(
      await (await client.api(
        person,
        "GET",
        `/api/v1/artifacts/${artifact.id}/runtime`,
      )).json(),
    );
    await send(person, "PUT", "runtime/consent", {
      declarationHash: runtime.declarationHash,
      granted,
    });
  };
});
