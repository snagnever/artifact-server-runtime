import {afterEach, beforeEach, describe, expect, test} from "vitest";
import {z} from "zod";

import {defaultDocumentLimits} from "../../src/core/artifact-data.js";
import {insertMemberSession} from "../support/member-session.js";
import {
  type Actor,
  type BrowserActor,
  errorSchema,
  type KeyActor,
  observe,
  RestrictedAccessClient,
  type RequestBody,
  type TestArtifact,
  unknownArtifactId,
} from "../support/restricted-access.js";
import {
  createTestInstallation,
  fetchVersion,
  removeTestInstallation,
  type RunningTestServer,
  startTestServer,
  type TestInstallation,
} from "../support/runtime-harness.js";

const runtimeStateSchema = z.object({
  consent: z.string(),
  declarationHash: z.string().nullable(),
  usage: z.object({documentBytes: z.number(), documentCount: z.number()}).loose(),
}).loose();
const documentPageSchema = z.object({
  documents: z.array(z.object({id: z.string()}).loose()),
  nextCursor: z.string().nullable(),
}).strict();

const declaration = {
  data: {
    collections: {
      board: {read: "member", write: "member"},
      config: {read: "manager", write: "manager"},
      votes: {read: "member", write: "author"},
    },
    personal: true,
  },
  version: 1,
};

async function answer(response: Promise<Response>) {
  const received = await response;
  const body: unknown = await received.json();
  return {body, status: received.status};
}

async function refusal(response: Promise<Response>) {
  const received = await response;
  return {
    code: errorSchema.parse(await received.json()).error.code,
    status: received.status,
  };
}

const consentRequired = {code: "CONSENT_REQUIRED", status: 403};

describe("artifact documents over HTTP", () => {
  let installation: TestInstallation;
  let server: RunningTestServer;
  let client: RestrictedAccessClient;
  let owner: KeyActor;
  let member: KeyActor;
  let artifact: TestArtifact;
  let versionUrl: string;

  const start = async (
    options: Parameters<typeof startTestServer>[1] = {},
  ): Promise<void> => {
    server = await startTestServer(installation, options);
    client = await RestrictedAccessClient.start(server, installation);
  };

  beforeEach(async () => {
    installation = await createTestInstallation();
    await start();
    owner = await client.member("Ada", "ada@example.test");
    member = await client.member("Ben", "ben@example.test");
    ({artifact, versionUrl} =
      await client.publish(owner, installation, "Poll", "account_required"));
    await declare(declaration);
  });

  afterEach(async () => {
    await server.stop();
    await removeTestInstallation(installation);
  });

  async function declare(next: RequestBody | null): Promise<void> {
    const response = await client.api(
      owner,
      "PUT",
      `/api/v1/artifacts/${artifact.id}/runtime`,
      {declaration: next, expectedCurrentVersionId: artifact.currentVersionId},
    );
    expect(response.status).toBe(200);
  }

  /** Sign the person of a key in through a new browser session. */
  function browser({memberId}: KeyActor): BrowserActor {
    if (memberId === null) throw new Error("A service key has no person.");
    return {cookies: insertMemberSession(installation, memberId), id: memberId};
  }

  const data = (
    actor: Actor | null,
    method: string,
    path: string,
    body?: RequestBody,
  ) => client.api(actor, method, `/api/v1/artifacts/${artifact.id}/data${path}`, body);

  const readRuntime = async (actor: Actor) => {
    const {body, status} = await answer(
      client.api(actor, "GET", `/api/v1/artifacts/${artifact.id}/runtime`),
    );
    expect(status).toBe(200);
    return runtimeStateSchema.parse(body);
  };

  const answerConsent = async (
    actor: Actor,
    granted: boolean,
    declarationHash?: string | null,
  ) => client.api(actor, "PUT", `/api/v1/artifacts/${artifact.id}/runtime/consent`, {
    declarationHash: declarationHash ?? (await readRuntime(actor)).declarationHash,
    granted,
  });

  const acceptedBrowser = async (actor: KeyActor): Promise<BrowserActor> => {
    const person = browser(actor);
    expect((await answerConsent(person, true)).status).toBe(200);
    return person;
  };

  test("RTM-004-B: a member accepts the declaration, then lists, reads, writes, merges, and deletes documents, and the acceptance remains in a new session", async () => {
    const ben = browser(member);
    const {consent, declarationHash} = await readRuntime(ben);
    expect(consent).toBe("required");
    expect(await answer(answerConsent(ben, true, declarationHash))).toEqual({
      body: {consent: "granted", declarationHash},
      status: 200,
    });

    const written = await data(ben, "PUT", "/shared/board/note:1", {
      expectedRevision: 0,
      value: {done: false, text: "first"},
    });
    expect(written.headers.get("Cache-Control")).toBe("private, no-store");
    expect(await answer(Promise.resolve(written))).toEqual({
      body: {
        collection: "board",
        id: "note:1",
        revision: 1,
        updatedAt: expect.any(String),
      },
      status: 200,
    });
    expect(await answer(data(ben, "PATCH", "/shared/board/note:1", {
      value: {done: null, text: "second"},
    }))).toMatchObject({body: {revision: 2}, status: 200});
    expect(await answer(data(ben, "PUT", "/personal/drafts/current", {value: {}})))
      .toMatchObject({body: {collection: "drafts", revision: 3}, status: 200});

    const stored = {
      author: expect.stringMatching(/^vis_/u),
      collection: "board",
      createdAt: expect.any(String),
      id: "note:1",
      revision: 2,
      updatedAt: expect.any(String),
      value: {text: "second"},
    };
    // A new session of the same person needs no new answer.
    const again = browser(member);
    expect((await readRuntime(again)).consent).toBe("granted");
    expect(await answer(data(again, "GET", "/shared/board/note:1")))
      .toEqual({body: stored, status: 200});
    expect(await answer(data(again, "GET", "/shared/board")))
      .toEqual({body: {documents: [stored], nextCursor: null}, status: 200});
    expect(await answer(data(again, "GET", "/shared"))).toEqual({
      body: {
        collections: [
          {collection: "board", documentCount: 1},
          {collection: "votes", documentCount: 0},
        ],
      },
      status: 200,
    });
    expect(await answer(data(again, "GET", "/personal"))).toEqual({
      body: {collections: [{collection: "drafts", documentCount: 1}]},
      status: 200,
    });

    expect(await answer(data(again, "DELETE", "/shared/board/note:1", {
      expectedRevision: 2,
    }))).toEqual({body: {existed: true}, status: 200});
    // A deletion can leave out its body, and a repeated deletion succeeds.
    expect(await answer(data(again, "DELETE", "/shared/board/note:1")))
      .toEqual({body: {existed: false}, status: 200});
    expect(await refusal(data(again, "GET", "/shared/board/note:1")))
      .toEqual({code: "DOCUMENT_NOT_FOUND", status: 404});
  });

  test("RTM-004-F: a session without current consent or a CSRF token is refused, no version origin serves a data route, and a restricted artifact stays hidden", async () => {
    const ben = browser(member);
    const requests = [
      ["GET", "/shared"],
      ["GET", "/shared/board"],
      ["GET", "/shared/board/note"],
      ["PUT", "/shared/board/note", {value: {}}],
      ["PATCH", "/shared/board/note", {value: {}}],
      ["DELETE", "/shared/board/note"],
      ["GET", "/personal"],
      ["GET", "/personal/drafts"],
      ["GET", "/personal/drafts/note"],
      ["PUT", "/personal/drafts/note", {value: {}}],
      ["PATCH", "/personal/drafts/note", {value: {}}],
      ["DELETE", "/personal/drafts/note"],
    ] as const;
    const refusals = () => Promise.all(requests.map(([method, path, body]) =>
      refusal(data(ben, method, path, body))
    ));
    const everyRequestRefused = requests.map(() => consentRequired);

    expect(await refusals()).toEqual(everyRequestRefused);
    expect(await answer(answerConsent(ben, false)))
      .toMatchObject({body: {consent: "refused"}, status: 200});
    expect(await refusals()).toEqual(everyRequestRefused);

    expect((await answerConsent(ben, true)).status).toBe(200);
    expect((await data(ben, "PUT", "/shared/board/note", {value: {}})).status).toBe(200);
    const {declarationHash: earlier} = await readRuntime(ben);
    await declare({...declaration, data: {...declaration.data, personal: false}});
    expect((await readRuntime(ben)).consent).toBe("required");
    expect(await refusals()).toEqual(everyRequestRefused);
    // The person cannot accept a declaration that is no longer current.
    expect(await refusal(answerConsent(ben, true, earlier))).toEqual(consentRequired);
    expect(await refusals()).toEqual(everyRequestRefused);
    expect((await readRuntime(owner)).usage.documentCount).toBe(1);

    expect((await answerConsent(ben, true)).status).toBe(200);
    const route = `/api/v1/artifacts/${artifact.id}/data/shared/board/note`;
    const withoutCsrf = client.headersFor(ben, {json: true});
    withoutCsrf.delete("X-CSRF-Token");
    const foreignOrigin = client.headersFor(ben, {json: true});
    foreignOrigin.set("Origin", new URL(versionUrl).origin);
    const payload = JSON.stringify({value: {}});
    const target = new URL(route, server.baseUrl);
    const rejected = await Promise.all([withoutCsrf, foreignOrigin].flatMap((headers) => [
      refusal(fetch(target, {body: payload, headers, method: "PUT"})),
      refusal(fetch(target, {body: payload, headers, method: "PATCH"})),
      refusal(fetch(target, {body: payload, headers, method: "DELETE"})),
    ]));
    expect(rejected).toEqual(
      rejected.map(() => ({code: "AUTHORIZATION_DENIED", status: 403})),
    );
    expect(await refusal(fetch(target)))
      .toEqual({code: "AUTHENTICATION_REQUIRED", status: 401});

    // The host of a version serves published files only, for any credential.
    const headers = client.headersFor(ben);
    headers.set("Authorization", `Bearer ${owner.token}`);
    const onVersionOrigin = await Promise.all(["GET", "PUT", "DELETE"].map(
      (method) => fetchVersion(server, new URL(route, versionUrl).href, method, headers),
    ));
    expect(await Promise.all(onVersionOrigin.map((response) =>
      refusal(Promise.resolve(response))
    ))).toEqual([
      {code: "VERSION_NOT_FOUND", status: 404},
      {code: "METHOD_NOT_ALLOWED", status: 405},
      {code: "METHOD_NOT_ALLOWED", status: 405},
    ]);
    expect(await answer(data(ben, "GET", "/shared/board/note")))
      .toMatchObject({body: {revision: 1}, status: 200});

    const restricted = await client.api(
      owner,
      "PATCH",
      `/api/v1/artifacts/${artifact.id}/access`,
      {accessSetting: "restricted", expectedCurrentVersionId: artifact.currentVersionId},
    );
    expect(restricted.status).toBe(200);
    const observed = (artifactId: string) => Promise.all([
      ...requests.map(async ([method, path, body]) => observe(await client.api(
        ben,
        method,
        `/api/v1/artifacts/${artifactId}/data${path}`,
        body,
      ))),
      client.api(ben, "PUT", `/api/v1/artifacts/${artifactId}/runtime/consent`, {
        declarationHash: "0".repeat(64),
        granted: true,
      }).then(observe),
    ]);
    const hidden = await observed(artifact.id);
    expect(hidden).toEqual(await observed(unknownArtifactId));
    expect(new Set(hidden.map(({status}) => status))).toEqual(new Set([404]));
  });

  test("RTM-004: an API key needs no consent, writes only with the capability, and cannot answer", async () => {
    const ben = await acceptedBrowser(member);
    await data(ben, "PUT", "/shared/board/note", {value: {text: "hello"}});
    expect((await readRuntime(member)).consent).toBe("not_required");
    expect(await answer(data(member, "GET", "/shared/board/note")))
      .toMatchObject({body: {value: {text: "hello"}}, status: 200});
    const denied = {code: "AUTHORIZATION_DENIED", status: 403};
    const change = {expectedRevision: 1, value: {}};
    const reader = await client.issueKey(member.memberId, "Reader", ["artifact:read"]);
    expect(await refusal(data(reader, "PUT", "/shared/board/note", change)))
      .toEqual(denied);
    expect(await answer(data(member, "PUT", "/shared/board/note", change)))
      .toMatchObject({body: {revision: 2}, status: 200});
    expect(await refusal(answerConsent(member, true))).toEqual(denied);
  });

  test("RTM-004: an artifact without a declaration has no consent to answer and keeps personal documents reachable", async () => {
    const ben = await acceptedBrowser(member);
    await data(ben, "PUT", "/personal/drafts/current", {value: {}});
    const {declarationHash} = await readRuntime(ben);
    await declare(null);
    expect((await readRuntime(ben)).consent).toBe("not_required");
    expect(await refusal(answerConsent(ben, true, declarationHash)))
      .toEqual({code: "RUNTIME_NOT_DECLARED", status: 404});
    expect(await refusal(data(ben, "PUT", "/personal/drafts/next", {value: {}})))
      .toEqual({code: "RUNTIME_NOT_DECLARED", status: 404});
    expect(await answer(data(ben, "DELETE", "/personal/drafts/current")))
      .toEqual({body: {existed: true}, status: 200});
  });

  test("RTM-004: an archived project accepts an answer and reads, and refuses writes", async () => {
    const ada = await acceptedBrowser(owner);
    await data(ada, "PUT", "/shared/board/note", {value: {}});
    const archived = await client.api(
      client.administrator,
      "POST",
      `/api/v1/projects/${artifact.projectId}/archive`,
    );
    expect(archived.status).toBe(200);
    const ben = browser(member);
    const inProject = (method: string, path: string, body?: RequestBody) => client.api(
      ben,
      method,
      `/api/v1/artifacts/${artifact.id}${path}?projectId=${artifact.projectId}`,
      body,
    );
    const {body} = await answer(inProject("GET", "/runtime"));
    const {declarationHash} = runtimeStateSchema.parse(body);
    expect((await inProject("PUT", "/runtime/consent", {declarationHash, granted: true})).status)
      .toBe(200);
    expect((await inProject("GET", "/data/shared/board/note")).status).toBe(200);
    expect(await refusal(inProject("PUT", "/data/shared/board/note", {value: {}})))
      .toEqual({code: "PROJECT_ARCHIVED", status: 409});
  });

  test("RTM-004: the personal area lists and returns its documents", async () => {
    const ben = await acceptedBrowser(member);
    await data(ben, "PUT", "/personal/drafts/current", {value: {text: "mine"}});
    expect(await answer(data(ben, "GET", "/personal/drafts"))).toMatchObject({
      body: {documents: [{id: "current", value: {text: "mine"}}], nextCursor: null},
      status: 200,
    });
    expect(await answer(data(ben, "GET", "/personal/drafts/current")))
      .toMatchObject({body: {id: "current", value: {text: "mine"}}, status: 200});
  });

  test("RTM-004: no cache keeps an answer of a data route", async () => {
    const ben = browser(member);
    const cacheControl = async (path: string) =>
      (await data(ben, "GET", path)).headers.get("Cache-Control");
    const paths = ["/shared", "/shared/board", "/shared/board/note", "/personal"];
    const uncached = paths.map(() => "private, no-store");
    expect(await Promise.all(paths.map(cacheControl))).toEqual(uncached);
    await answerConsent(ben, true);
    expect(await Promise.all(paths.map(cacheControl))).toEqual(uncached);
  });

  test("RTM-004: a list continues from its cursor and refuses a page size out of range", async () => {
    const ben = await acceptedBrowser(member);
    await Promise.all(["a", "b", "c"].map((id) =>
      data(ben, "PUT", `/shared/board/${id}`, {value: {}})
    ));
    const list = async (query: string) => {
      const {body} = await answer(data(ben, "GET", `/shared/board?${query}`));
      const page = documentPageSchema.parse(body);
      return {...page, documents: page.documents.map(({id}) => id)};
    };
    const first = await list("limit=2");
    expect(first).toEqual({documents: ["a", "b"], nextCursor: expect.any(String)});
    expect(await list(`limit=2&cursor=${first.nextCursor}`))
      .toEqual({documents: ["c"], nextCursor: null});
    const outOfRange = ["0", "201", "1.5", "many"];
    expect(await Promise.all(outOfRange.map((limit) =>
      refusal(data(ben, "GET", `/shared/board?limit=${limit}`))
    ))).toEqual(outOfRange.map(() => ({code: "INVALID_INPUT", status: 422})));
  });

  test("RTM-004: each refused change has its documented code and changes nothing", async () => {
    const ben = await acceptedBrowser(member);
    const ada = await acceptedBrowser(owner);
    expect((await data(ada, "PUT", "/shared/votes/ada", {value: {}})).status).toBe(200);
    const put = (path: string, body: RequestBody) => refusal(data(ben, "PUT", path, body));
    const invalid = {code: "INVALID_DOCUMENT", status: 400};
    const malformed = {code: "INVALID_INPUT", status: 422};
    expect(await put("/shared/votes/ada", {value: {}}))
      .toEqual({code: "DATA_ACCESS_DENIED", status: 403});
    expect(await put("/shared/config/theme", {value: {}}))
      .toEqual({code: "DATA_ACCESS_DENIED", status: 403});
    expect(await put("/shared/other/note", {value: {}}))
      .toEqual({code: "RUNTIME_NOT_DECLARED", status: 404});
    expect(await put("/shared/board/note", {expectedRevision: 7, value: {}}))
      .toEqual({code: "DOCUMENT_CONFLICT", status: 409});
    expect(await put("/shared/board/note", {value: {text: "x".repeat(262_144)}}))
      .toEqual({code: "DOCUMENT_TOO_LARGE", status: 413});
    expect(await put("/shared/board/note", {expectedRevision: -1, value: {}}))
      .toEqual(invalid);
    expect(await put("/shared/board/note", {value: ["list"]})).toEqual(invalid);
    expect(await put("/shared/board/%2Fnote", {value: {}})).toEqual(invalid);
    expect(await put("/shared/Board/note", {value: {}})).toEqual(invalid);
    expect(await put("/shared/board/note", {})).toEqual(malformed);
    expect(await put("/shared/board/note", {other: 1, value: {}})).toEqual(malformed);
    expect(await put("/everyone/board/note", {value: {}}))
      .toEqual({code: "NOT_FOUND", status: 404});
    expect((await readRuntime(ben)).usage.documentCount).toBe(1);
  });

  test("RTM-004: a value reaches the document rules without a change", async () => {
    const ben = await acceptedBrowser(member);
    const send = (body: string) => fetch(
      new URL(
        `/api/v1/artifacts/${artifact.id}/data/shared/board/raw`,
        server.baseUrl,
      ),
      {body, headers: client.headersFor(ben, {json: true}), method: "PUT"},
    );
    const depth = 100_000;
    expect(await refusal(send(
      `{"value":${"{\"a\":".repeat(depth)}1${"}".repeat(depth)}}`,
    ))).toEqual({code: "INVALID_DOCUMENT", status: 400});
    expect((await send('{"value":{"__proto__":{"admin":true},"é":"\\u0000"}}')).status)
      .toBe(200);
    const stored = await data(ben, "GET", "/shared/board/raw");
    expect(await stored.text()).toContain(
      '"value":{"__proto__":{"admin":true},"é":"\\u0000"}',
    );
  });

  test("RTM-004: the limits of the operator apply to writes and appear in the quota use", async () => {
    await server.stop();
    await start({
      documentLimits: {
        ...defaultDocumentLimits,
        artifactDocuments: 1,
        documentBytes: 20,
      },
    });
    const ben = await acceptedBrowser(member);
    expect((await readRuntime(ben)).usage).toEqual({
      documentBytes: 0,
      documentCount: 0,
      maximumDocumentBytes: defaultDocumentLimits.artifactBytes,
      maximumDocumentCount: 1,
    });
    expect(await refusal(data(ben, "PUT", "/shared/board/a", {
      value: {text: "more than twenty bytes"},
    }))).toEqual({code: "DOCUMENT_TOO_LARGE", status: 413});
    expect((await data(ben, "PUT", "/shared/board/a", {value: {}})).status).toBe(200);
    expect(await refusal(data(ben, "PUT", "/shared/board/b", {value: {}})))
      .toEqual({code: "DATA_QUOTA_EXCEEDED", status: 409});
  });
});
