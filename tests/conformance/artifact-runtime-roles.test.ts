import {afterAll, beforeAll, describe, expect, test} from "vitest";
import {z} from "zod";

import {defaultDocumentLimits} from "../../src/core/artifact-data.js";
import {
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
  "boards": {read: "member", write: "manager"},
  "boards/{board}/cards": {read: "member", write: "author"},
  "boards/{board}/cards/{card}/news": {read: "public", write: "member"},
  "staff": {read: "manager", write: "member"},
};
const declaration = {data: {collections, personal: true}, version: 2};
const cards = "boards/roadmap/cards";
const news = `${cards}/first/news`;
const pageSchema = z.object({
  documents: z.array(z.object({id: z.string()}).loose()),
}).loose();
const failureSchema = z.object({
  error: z.object({code: z.string(), message: z.string()}).loose(),
});

/** The status of a response, with the code of its error. */
const answer = async (pending: Promise<Response>) => {
  const response = await pending;
  const failure = errorSchema.safeParse(await response.json());
  return failure.success
    ? `${response.status} ${failure.data.error.code}`
    : `${response.status}`;
};

/** The error code of a tool result. */
const codeOf = ({structured}: {readonly structured: unknown}) =>
  failureSchema.safeParse(structured).data?.error.code ?? "allowed";

const none = {delete: "none", read: false, write: "none"};
const anyDocument = {delete: "any", read: true, write: "any"};

describe("nested collections and roles of artifact documents", () => {
  let installation: TestInstallation;
  let server: RunningTestServer;
  let client: RestrictedAccessClient;
  let owner: KeyActor;
  let member: KeyActor;
  let artifact: TestArtifact;
  let closedArtifact: TestArtifact;

  beforeAll(async () => {
    installation = await createTestInstallation();
    server = await startTestServer(installation);
    client = await RestrictedAccessClient.start(server, installation);
    owner = await client.member("Ada", "ada@example.test");
    member = await client.member("Ben", "ben@example.test");
    ({artifact} =
      await client.publish(owner, installation, "Boards", "public_link"));
    ({artifact: closedArtifact} =
      await client.publish(owner, installation, "Closed", "account_required"));
    const declared = await Promise.all([artifact, closedArtifact].map((target) =>
      declare(target, declaration)
    ));
    if (declared.some(({isError}) => isError)) {
      throw new Error("The declaration was refused.");
    }
  });

  afterAll(async () => {
    await server.stop();
    await removeTestInstallation(installation);
  });

  const declare = (target: TestArtifact, next: RequestBody) =>
    client.mcp(owner, "artifact_set_runtime", {
      artifactId: target.id,
      declaration: next,
      expectedCurrentVersionId: target.currentVersionId,
      idempotencyKey: `declare-${crypto.randomUUID()}`,
    });

  const http = (actor: KeyActor, method: string, path: string, body?: RequestBody) =>
    client.api(actor, method, `/api/v1/artifacts/${artifact.id}/data/${path}`, body);

  const anonymous = (path: string, init: RequestInit = {}) =>
    fetch(`${server.baseUrl}/api/v1/public/artifacts/${artifact.id}/data/${path}`, init);

  const tool = (actor: KeyActor, name: string, input: RequestBody = {}) =>
    client.mcp(actor, name, {artifactId: artifact.id, ...input});

  const create = (actor: KeyActor, path: string, input: RequestBody = {}) =>
    http(actor, "PUT", path, {expectedRevision: 0, value: {title: path}, ...input});

  test("RTM-010-B: nested collections follow their declared path over HTTP and MCP, and the tools describe the access and the use", async () => {
    expect(await answer(create(owner, "shared/boards/roadmap"))).toBe("200");
    expect(await answer(create(member, `shared/${cards}/first`))).toBe("200");
    expect(await answer(create(owner, `shared/${cards}/second`))).toBe("200");
    expect(await answer(create(member, `shared/${news}/one`))).toBe("200");
    expect(await answer(create(member, "shared/boards/other/cards/third"))).toBe("200");
    expect(await answer(create(member, "personal/notes/a/parts/b"))).toBe("200");
    const written = await tool(member, "data_batch", {
      idempotencyKey: "nested-batch-key-0001",
      writes: [{
        collection: cards,
        documentId: "query",
        expectedRevision: 0,
        op: "set",
        scope: "shared",
        value: {title: "A document with the name of a route"},
      }],
    });
    expect(written).toMatchObject({isError: false});

    const listed = pageSchema.parse(
      await (await http(member, "GET", `shared/${cards}`)).json(),
    );
    expect(listed.documents.map(({id}) => id)).toEqual(["first", "query", "second"]);
    expect(await (await http(member, "GET", `shared/${cards}/query`)).json())
      .toMatchObject({collection: cards, id: "query"});
    // A client that encodes the complete path gets the same collection.
    expect(await (await http(member, "GET", `shared/${encodeURIComponent(cards)}/first`)).json())
      .toMatchObject({collection: cards, id: "first"});
    const queried = await http(member, "POST", `shared/${cards}/query`, {
      where: [{field: ["$id"], op: "eq", value: "second"}],
    });
    expect(pageSchema.parse(await queried.json()).documents).toMatchObject([{id: "second"}]);
    expect(await tool(member, "data_get", {
      collection: cards,
      documentId: "first",
      scope: "shared",
    })).toMatchObject({structured: {document: {collection: cards, id: "first"}}});
    expect(pageSchema.parse(await (await anonymous(`shared/${news}`)).json()).documents)
      .toMatchObject([{id: "one"}]);
    expect(await (await anonymous(`shared/${news}/one`)).json()).toMatchObject({id: "one"});
    expect(await answer(anonymous(`shared/${news}/query`, {body: "{}", method: "POST"})))
      .toBe("200");

    // A collection of cards stays after the deletion of its board.
    expect(await answer(create(owner, "shared/boards/other"))).toBe("200");
    const board = z.object({revision: z.number()}).loose().parse(
      await (await http(owner, "GET", "shared/boards/other")).json(),
    );
    expect(await answer(http(owner, "DELETE", "shared/boards/other", {
      expectedRevision: board.revision,
    }))).toBe("200");
    expect(await answer(http(member, "GET", "shared/boards/other/cards/third"))).toBe("200");

    expect((await tool(member, "data_list", {scope: "shared"})).structured).toMatchObject({
      collections: [
        {collection: "boards", documentCount: 1},
        {collection: "boards/other/cards", documentCount: 1},
        {collection: cards, documentCount: 3},
        {collection: news, documentCount: 1},
      ],
    });
    expect((await tool(member, "data_rules")).structured).toEqual({
      personal: anyDocument,
      role: "member",
      shared: [
        {collection: "boards", levels: collections.boards, you: {...none, read: true}},
        {
          collection: "boards/{board}/cards",
          levels: collections["boards/{board}/cards"],
          you: {delete: "own", read: true, write: "own"},
        },
        {
          collection: "boards/{board}/cards/{card}/news",
          levels: collections["boards/{board}/cards/{card}/news"],
          you: anyDocument,
        },
        {collection: "staff", levels: collections.staff, you: {...anyDocument, read: false}},
      ],
    });
    const usageSchema = z.object({
      limits: z.unknown(),
      personal: z.object({documentBytes: z.number(), documentCount: z.number()}),
      shared: z.array(z.object({
        collection: z.string(),
        declared: z.boolean(),
        documentBytes: z.number(),
        documentCount: z.number(),
      })),
      total: z.object({documentBytes: z.number(), documentCount: z.number()}),
    });
    const usage = usageSchema.parse((await tool(member, "data_usage")).structured);
    expect(usage.limits).toEqual(defaultDocumentLimits);
    expect(usage.shared.map(({collection, declared, documentCount}) =>
      [collection, declared, documentCount])).toEqual([
      ["boards", true, 1],
      ["boards/{board}/cards", true, 4],
      ["boards/{board}/cards/{card}/news", true, 1],
    ]);
    expect(usage.personal.documentCount).toBe(1);
    expect(usage.total).toEqual({
      documentBytes: [usage.personal, ...usage.shared]
        .reduce((sum, {documentBytes}) => sum + documentBytes, 0),
      documentCount: 7,
    });
    const first = z.object({author: z.string()}).loose().parse(
      await (await http(owner, "GET", `shared/${cards}/first`)).json(),
    );
    expect((await tool(member, "data_whoami")).structured)
      .toEqual({role: "member", visitorId: first.author});
    expect((await tool(owner, "data_whoami")).structured)
      .toEqual({role: "manager", visitorId: expect.stringMatching(/^vis_/u)});
  });

  test("RTM-010-F: undeclared paths and overlapping patterns are refused, and a lower role gets the refusals of that role", async () => {
    expect(await answer(create(owner, "shared/staff/payroll"))).toBe("200");
    const undeclared = await Promise.all([
      answer(create(member, "shared/boards/roadmap/lists/a")),
      answer(create(owner, "shared/boards/roadmap/lists/a")),
      answer(http(member, "GET", "shared/staff/payroll/history")),
      answer(anonymous("shared/boards/roadmap/lists")),
    ]);
    expect(undeclared).toEqual(undeclared.map(() => "404 RUNTIME_NOT_DECLARED"));
    const invalid = await Promise.all([
      "shared/boards/roadmap/cards/first/news/one/deep",
      "shared/boards/.hidden/cards",
      "shared/boards//cards",
      "shared/boards/roadmap/Cards",
    ].map((path) => answer(http(member, "GET", path))));
    expect(invalid).toEqual(invalid.map(() => "400 INVALID_DOCUMENT"));

    const levels = collections.boards;
    const refused = await Promise.all([
      {"boards/{a}/cards": levels, "boards/{b}/cards": levels},
      {"boards/{board}": levels},
      {"boards/roadmap/cards": levels},
      {"boards/{Board}/cards": levels},
      {"a/{a}/b/{b}/c/{c}/d": levels},
    ].map(async (named) => {
      const result = await declare(artifact, {data: {collections: named}, version: 2});
      return codeOf(result);
    }));
    expect(refused).toEqual(refused.map(() => "INVALID_RUNTIME_DECLARATION"));
    const version1 = await declare(artifact, {data: {collections}, version: 1});
    expect(failureSchema.parse(version1.structured).error.message)
      .toContain("Only version 2 can name nested collections");

    /** Each request that a role can make, with the answer that it gets. */
    const attempts = async (
      actor: KeyActor,
      asRole: string | null,
      label: string,
    ) => {
      const role = asRole === null ? "" : `?asRole=${asRole}`;
      const input = asRole === null ? {} : {asRole};
      const change = {collection: "boards", documentId: label, scope: "shared"};
      const {structured} = await tool(actor, "data_rules", input);
      return {
        answers: [
          await answer(http(actor, "GET", `shared/staff${role}`)),
          await answer(http(actor, "GET", `shared/staff/payroll${role}`)),
          await answer(http(actor, "POST", `shared/staff/query${role}`, {})),
          await answer(http(actor, "GET", `shared/unknown${role}`)),
          await answer(create(actor, `shared/boards/${label}${role}`)),
          await answer(http(actor, "PATCH", `shared/${cards}/second${role}`, {
            expectedRevision: 1,
            value: {},
          })),
          await answer(http(actor, "DELETE", `shared/staff/absent${role}`, {
            expectedRevision: 1,
          })),
          codeOf(await tool(actor, "data_list", {
            ...input,
            collection: "staff",
            scope: "shared",
          })),
          codeOf(await tool(actor, "data_query", {
            ...input,
            collection: "staff",
            scope: "shared",
          })),
          codeOf(await tool(actor, "data_write", {
            ...input,
            ...change,
            expectedRevision: 0,
            idempotencyKey: "refused-write-key-0001",
            value: {},
          })),
          codeOf(await tool(actor, "data_batch", {
            ...input,
            idempotencyKey: "refused-batch-key-0001",
            writes: [{...change, expectedRevision: 0, op: "set", value: {}}],
          })),
          codeOf(await tool(actor, "data_delete", {
            ...input,
            ...change,
            expectedRevision: 1,
          })),
        ],
        collections: (await tool(actor, "data_list", {...input, scope: "shared"})).structured,
        rules: structured,
      };
    };
    // The card of the owner exists, so that a member finds another author.
    await create(owner, `shared/${cards}/second`);
    const asMember = await attempts(member, null, "refused");
    expect(asMember.answers).toContain("403 DATA_ACCESS_DENIED");
    expect(await attempts(member, "member", "refused")).toEqual(asMember);
    const reduced = await attempts(owner, "member", "refused");
    // The owner is the author of this card, so only the author rule differs.
    expect(reduced.answers[5]).toBe("409 DOCUMENT_CONFLICT");
    expect(asMember.answers[5]).toBe("403 DATA_ACCESS_DENIED");
    expect({...reduced, answers: reduced.answers.with(5, "")})
      .toEqual({...asMember, answers: asMember.answers.with(5, "")});

    // The role `public` gets the answers of the routes without an account.
    const publicPaths = ["shared/boards", "shared/staff/payroll", "shared/unknown", `shared/${news}`];
    expect(await Promise.all(publicPaths.map((path) =>
      answer(http(owner, "GET", `${path}?asRole=public`))
    ))).toEqual(await Promise.all(publicPaths.map((path) => answer(anonymous(path)))));
    expect(await answer(http(owner, "GET", "personal/notes?asRole=public")))
      .toBe("403 DATA_ACCESS_DENIED");
    expect(await answer(create(owner, `shared/${news}/two?asRole=public`)))
      .toBe("403 DATA_ACCESS_DENIED");
    expect(codeOf(await client.mcp(owner, "data_list", {
      artifactId: closedArtifact.id,
      asRole: "public",
      collection: news,
      scope: "shared",
    }))).toBe("ARTIFACT_NOT_FOUND");

    // No value selects a higher role.
    expect(await answer(http(member, "GET", "shared/staff?asRole=manager")))
      .toBe("422 INVALID_INPUT");
    expect(await tool(member, "data_rules", {asRole: "manager"}))
      .toMatchObject({isError: true});
    expect((await tool(member, "data_rules", {asRole: "member"})).structured)
      .toMatchObject({role: "member"});
  });
});
