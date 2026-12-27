import {afterEach, beforeEach, describe, expect, test} from "vitest";

import {insertMemberSession} from "../support/member-session.js";
import {
  type Actor,
  type BrowserActor,
  errorSchema,
  type KeyActor,
  RestrictedAccessClient,
  type RequestBody,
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
  board: {read: "member", write: "member"},
  secrets: {read: "manager", write: "manager"},
  votes: {read: "member", write: "author"},
};

async function answer(response: Promise<Response>) {
  const received = await response;
  const body: unknown = await received.json();
  return {body, status: received.status};
}

async function refusal(response: Promise<Response>) {
  const {body, status} = await answer(response);
  return {code: errorSchema.parse(body).error.code, status};
}

const record = (collection: string, documentId: string) =>
  `/records?${new URLSearchParams({collection, documentId})}`;

describe("the stored data of a page for its managers", () => {
  let installation: TestInstallation;
  let server: RunningTestServer;
  let client: RestrictedAccessClient;
  let owner: KeyActor;
  let member: KeyActor;
  let artifact: TestArtifact;

  beforeEach(async () => {
    installation = await createTestInstallation();
    server = await startTestServer(installation);
    client = await RestrictedAccessClient.start(server, installation);
    owner = await client.member("Ada", "ada@example.test");
    member = await client.member("Ben", "ben@example.test");
    ({artifact} = await client.publish(owner, installation, "Poll", "account_required"));
    await declare({data: {collections, personal: true}, version: 1});
    await write(member, "shared/board/note", {text: "Hello"});
    await write(member, "shared/votes/ben", {choice: "soup"});
    await write(owner, "shared/votes/ada", {choice: "rice"});
    await write(owner, "shared/secrets/plan", {text: "Hidden"});
    await write(member, "personal/drafts/note", {text: "Private words"});
  });

  afterEach(async () => {
    await server.stop();
    await removeTestInstallation(installation);
  });

  async function declare(declaration: RequestBody | null): Promise<void> {
    const response = await client.api(
      owner, "PUT", `/api/v1/artifacts/${artifact.id}/runtime`,
      {declaration, expectedCurrentVersionId: artifact.currentVersionId},
    );
    expect(response.status).toBe(200);
  }

  async function write(actor: KeyActor, path: string, value: RequestBody): Promise<void> {
    const response = await client.api(
      actor, "PUT", `/api/v1/artifacts/${artifact.id}/data/${path}`,
      {expectedRevision: 0, value},
    );
    expect(response.status).toBe(200);
  }

  function browser({memberId}: KeyActor): BrowserActor {
    if (memberId === null) throw new Error("A service key has no person.");
    return {cookies: insertMemberSession(installation, memberId), id: memberId};
  }

  const stored = (actor: Actor | null, method = "GET", path = "", body?: RequestBody) =>
    client.api(actor, method, `/api/v1/artifacts/${artifact.id}/stored-data${path}`, body);

  test("RTM-036-B: the owner lists, changes, and deletes shared records without an answer to the page, and keeps the records of a collection that the page no longer names until their deletion", async () => {
    const ada = browser(owner);
    expect(await refusal(client.api(ada, "GET", `/api/v1/artifacts/${artifact.id}/data/shared`)))
      .toEqual({code: "CONSENT_REQUIRED", status: 403});

    expect(await answer(stored(ada))).toEqual({
      body: {
        collections: [
          {collection: "board", declared: true, delete: "any", documentCount: 1, write: "any"},
          {collection: "secrets", declared: true, delete: "any", documentCount: 1, write: "any"},
          {collection: "votes", declared: true, delete: "any", documentCount: 2, write: "own"},
        ],
        visitorId: expect.any(String),
      },
      status: 200,
    });
    expect(await answer(stored(ada, "GET", "/records?collection=board"))).toMatchObject({
      body: {documents: [{id: "note", revision: 1, value: {text: "Hello"}}], nextCursor: null},
      status: 200,
    });
    expect(await answer(stored(ada, "PUT", record("board", "note"), {
      expectedRevision: 1, value: {text: "Corrected"},
    }))).toMatchObject({status: 200});
    expect(await answer(client.api(
      member, "GET", `/api/v1/artifacts/${artifact.id}/data/shared/board/note`,
    ))).toMatchObject({body: {value: {text: "Corrected"}}, status: 200});
    expect(await answer(stored(ada, "DELETE", record("votes", "ben"), {expectedRevision: 2})))
      .toEqual({body: {existed: true}, status: 200});

    await declare(null);
    expect(await answer(stored(ada))).toMatchObject({
      body: {collections: [
        {collection: "board", declared: false, delete: "any", write: "none"},
        {collection: "secrets"},
        {collection: "votes", documentCount: 1},
      ]},
    });
    // The page did not get an answer from the owner in any of these steps.
    await declare({data: {collections, personal: true}, version: 1});
    expect(await answer(client.api(ada, "GET", `/api/v1/artifacts/${artifact.id}/runtime`)))
      .toMatchObject({body: {consent: "required"}});
  });

  test("RTM-036-F: a member and an anonymous person get nothing, personal documents never appear, the record of another author keeps its text, and an old revision changes nothing", async () => {
    const ada = browser(owner);
    const change = {expectedRevision: 1, value: {}};
    const denied = {code: "DATA_ACCESS_DENIED", status: 403};
    const refusedFor = (actor: Actor | null) => Promise.all([
      refusal(stored(actor)),
      refusal(stored(actor, "GET", "/records?collection=board")),
      refusal(stored(actor, "PUT", record("board", "note"), change)),
      refusal(stored(actor, "DELETE", record("board", "note"), {expectedRevision: 1})),
    ]);
    expect(await refusedFor(browser(member))).toEqual([denied, denied, denied, denied]);
    expect(await refusedFor(member)).toEqual([denied, denied, denied, denied]);
    expect(new Set((await refusedFor(null)).map(({status}) => status))).toEqual(new Set([401]));

    const text = JSON.stringify([
      await answer(stored(ada)),
      await answer(stored(ada, "GET", "/records?collection=drafts")),
      await answer(stored(ada, "GET", "/records?collection=board&scope=personal")),
    ]);
    expect(text).not.toContain("Private words");
    expect(text).toContain("Hello");

    // The page promised that only the author changes a record of this collection.
    expect(await refusal(stored(ada, "PUT", record("votes", "ben"), {
      expectedRevision: 2, value: {choice: "rice"},
    }))).toEqual(denied);
    expect(await refusal(stored(ada, "PUT", record("board", "note"), {
      expectedRevision: 9, value: {text: "Too late"},
    }))).toEqual({code: "DOCUMENT_CONFLICT", status: 409});
    expect((await stored(ada, "PUT", record("board", "note"), {value: {}})).status).toBe(422);
    expect((await stored(ada, "DELETE", record("board", "note"), {})).status).toBe(422);
    expect(await answer(stored(ada, "GET", "/records?collection=board")))
      .toMatchObject({body: {documents: [{revision: 1, value: {text: "Hello"}}]}});
  });
});
