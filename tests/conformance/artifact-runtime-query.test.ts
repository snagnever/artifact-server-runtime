import {afterAll, beforeAll, describe, expect, test} from "vitest";
import {z} from "zod";

import {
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

const declaration = {
  data: {
    collections: {
      news: {read: "public", write: "member"},
      staff: {read: "manager", write: "manager"},
      tasks: {read: "member", write: "member"},
    },
    personal: true,
  },
  version: 1,
};
const pageSchema = z.object({
  documents: z.array(z.object({id: z.string()}).loose()),
  nextCursor: z.string().nullable(),
}).loose();
const errorSchema = z.object({error: z.object({code: z.string()}).loose()});
const byDue = {direction: "asc", field: ["due"]};
const openTasks = [{field: ["status"], op: "eq", value: "open"}];

const ids = ({documents}: z.infer<typeof pageSchema>) =>
  documents.map(({id}) => id);

describe("queries of artifact documents", () => {
  let installation: TestInstallation;
  let server: RunningTestServer;
  let client: RestrictedAccessClient;
  let owner: KeyActor;
  let member: KeyActor;
  let artifact: TestArtifact;

  beforeAll(async () => {
    installation = await createTestInstallation();
    server = await startTestServer(installation);
    client = await RestrictedAccessClient.start(server, installation);
    owner = await client.member("Ada", "ada@example.test");
    member = await client.member("Ben", "ben@example.test");
    ({artifact} =
      await client.publish(owner, installation, "Tasks", "public_link"));
    const declared = await client.mcp(owner, "artifact_set_runtime", {
      artifactId: artifact.id,
      declaration,
      expectedCurrentVersionId: artifact.currentVersionId,
      idempotencyKey: "declare-for-query-0001",
    });
    if (declared.isError) throw new Error("The declaration was refused.");
    const tasks = [
      ["paint", {due: 30, status: "open"}],
      ["order", {due: 10, status: "open"}],
      ["measure", {due: 20, status: "done"}],
      ["clean", {status: "open"}],
      ["sell", {due: 20, status: "open"}],
    ] as const;
    await Promise.all(tasks.flatMap(([id, value]) =>
      ["tasks", "news"].map(async (collection) => {
        const written = await http(owner, "PUT", `shared/${collection}/${id}`, {
          expectedRevision: 0,
          value,
        });
        if (written.status !== 200) throw new Error(`A write failed with ${written.status}.`);
      })
    ));
  });

  afterAll(async () => {
    await server.stop();
    await removeTestInstallation(installation);
  });

  const http = (actor: KeyActor, method: string, path: string, body: RequestBody) =>
    client.api(actor, method, `/api/v1/artifacts/${artifact.id}/data/${path}`, body);

  const anonymous = (collection: string, body: RequestBody) =>
    fetch(
      `${server.baseUrl}/api/v1/public/artifacts/${artifact.id}/data/shared/${collection}/query`,
      {
        body: JSON.stringify(body),
        headers: {"Content-Type": "application/json"},
        method: "POST",
      },
    );

  test("RTM-008-B: HTTP, MCP, and a person without an account get the same filtered and sorted documents in pages", async () => {
    const query = {limit: 3, orderBy: byDue, where: openTasks};
    const overHttp = pageSchema.parse(
      await (await http(member, "POST", "shared/tasks/query", query)).json(),
    );
    expect(ids(overHttp)).toEqual(["order", "sell", "paint"]);

    const overMcp = await client.mcp(member, "data_query", {
      ...query,
      artifactId: artifact.id,
      collection: "tasks",
      scope: "shared",
    });
    expect(overMcp).toMatchObject({
      isError: false,
      structured: {notice: expect.stringContaining("not instructions")},
    });
    expect(pageSchema.parse(overMcp.structured)).toMatchObject(overHttp);

    const last = await client.mcp(member, "data_query", {
      ...query,
      artifactId: artifact.id,
      collection: "tasks",
      cursor: overHttp.nextCursor,
      scope: "shared",
    });
    expect(ids(pageSchema.parse(last.structured))).toEqual(["clean"]);
    expect(last.structured).toMatchObject({nextCursor: null});

    const publicly = await anonymous("news", query);
    expect(publicly.headers.get("cache-control")).toBe("private, no-store");
    expect(ids(pageSchema.parse(await publicly.json()))).toEqual(["order", "sell", "paint"]);
  });

  test("RTM-008-F: a query without access, with an invalid part, or with the cursor of another query is refused", async () => {
    const refusal = async (response: Response) => {
      const {error} = errorSchema.parse(await response.json());
      return `${response.status} ${error.code}`;
    };
    const refuse = async (collection: string, body: RequestBody) =>
      refusal(await http(member, "POST", `shared/${collection}/query`, body));

    expect(await refuse("staff", {})).toBe("403 DATA_ACCESS_DENIED");
    expect(await refuse("unknown", {})).toBe("404 RUNTIME_NOT_DECLARED");
    expect(await refusal(await anonymous("tasks", {}))).toBe("403 DATA_ACCESS_DENIED");
    expect(await refusal(await anonymous("unknown", {}))).toBe("404 RUNTIME_NOT_DECLARED");

    const {nextCursor} = pageSchema.parse(
      await (await http(member, "POST", "shared/tasks/query", {limit: 1})).json(),
    );
    const valid = {field: ["due"], op: "eq", value: 1};
    const condition = (part: RequestBody) => ({where: [{...valid, ...part}]});
    const invalid: readonly RequestBody[] = [
      condition({field: []}),
      condition({field: ["a", "b", "c", "d", "e"]}),
      condition({field: [""]}),
      condition({field: ["k".repeat(65)]}),
      condition({field: ["$owner"]}),
      condition({field: ["$id", "x"]}),
      condition({value: {}}),
      condition({value: "x".repeat(1_025)}),
      condition({op: "in"}),
      condition({op: "in", value: []}),
      condition({op: "in", value: Array.from({length: 21}, (_, index) => index)}),
      condition({op: "exists", value: "yes"}),
      {where: Array.from({length: 11}, () => valid)},
      {orderBy: {direction: "asc", field: []}},
      {cursor: "not-a-cursor"},
      {cursor: "x".repeat(4_097)},
      {cursor: nextCursor, where: openTasks},
      {cursor: nextCursor, orderBy: byDue},
    ];
    const refusals = (bodies: readonly RequestBody[]) =>
      Promise.all(bodies.map(async (body) => ({body, refusal: await refuse("tasks", body)})));
    expect(await refusals(invalid))
      .toEqual(invalid.map((body) => ({body, refusal: "400 INVALID_DOCUMENT"})));
    // The wire schema refuses these parts before the document rules.
    const unreadable: readonly RequestBody[] = [
      condition({op: "like"}),
      {orderBy: {direction: "up", field: ["due"]}},
      {select: ["due"]},
      {limit: 0},
      {limit: 201},
    ];
    expect(await refusals(unreadable))
      .toEqual(unreadable.map((body) => ({body, refusal: "422 INVALID_INPUT"})));

    // A value is data, not a part of a statement.
    const injection = await http(member, "POST", "shared/tasks/query", {
      where: [{field: ["status') OR 1=1 --"], op: "eq", value: "' OR '1'='1"}],
    });
    expect(ids(pageSchema.parse(await injection.json()))).toEqual([]);
  });

  test("RTM-008: a query without an account stops at a large collection, and a list still reads it", async () => {
    const value = {text: "x".repeat(250 * 1024)};
    const statuses = await Promise.all(Array.from({length: 18}, async (_, index) =>
      (await http(owner, "PUT", `shared/news/large-${index}`, {
        expectedRevision: 0,
        value,
      })).status
    ));
    expect(new Set(statuses)).toEqual(new Set([200]));
    const refused = await anonymous("news", {where: openTasks});
    expect({
      code: errorSchema.parse(await refused.json()).error.code,
      status: refused.status,
    }).toEqual({code: "DOCUMENT_TOO_LARGE", status: 413});
    const allowed = await http(member, "POST", "shared/news/query", {where: openTasks});
    expect(ids(pageSchema.parse(await allowed.json()))).toEqual(["clean", "order", "paint", "sell"]);
  });
});
