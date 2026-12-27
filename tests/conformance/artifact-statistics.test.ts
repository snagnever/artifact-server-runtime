import {afterEach, beforeEach, expect, test} from "vitest";
import {z} from "zod";

import {insertMemberSession} from "../support/member-session.js";
import {
  type Actor,
  type BrowserActor,
  type KeyActor,
  RestrictedAccessClient,
} from "../support/restricted-access.js";
import {
  createTestInstallation,
  removeTestInstallation,
  type RunningTestServer,
  startTestServer,
  type TestInstallation,
} from "../support/runtime-harness.js";

const totalsSchema = z.object({
  lastViewedAt: z.string().nullable(),
  people: z.number(),
  publicViews: z.number(),
  reuses: z.number(),
  views: z.number(),
}).strict();
const statisticsSchema = z.object({
  statistics: totalsSchema.nullable(),
  viewerActivity: z.boolean(),
  viewers: z.array(z.object({
    lastViewedAt: z.string(),
    name: z.string().nullable(),
  }).strict()).nullable(),
}).strict();
const listSchema = z.object({
  artifacts: z.array(totalsSchema.extend({
    artifactId: z.string(),
    name: z.string(),
    projectId: z.string(),
    projectName: z.string(),
  })),
  incomplete: z.boolean(),
  viewerActivity: z.boolean(),
}).strict();
const toolSchema = z.object({statistics: totalsSchema.nullable()}).loose();

const browserHeaders = {Accept: "text/html,application/xhtml+xml", "Sec-Fetch-Dest": "document"};
const administration = "/api/v1/administration/statistics";
const unused = {lastViewedAt: null, people: 0, publicViews: 0, reuses: 0, views: 0};

let installation: TestInstallation;
let server: RunningTestServer;
let client: RestrictedAccessClient;

beforeEach(async () => {
  installation = await createTestInstallation();
  server = await startTestServer(installation);
  client = await RestrictedAccessClient.start(server, installation);
});

afterEach(async () => {
  await server.stop();
  await removeTestInstallation(installation);
});

const inBrowser = ({memberId}: KeyActor): BrowserActor => {
  if (memberId === null) throw new Error("The key has no member.");
  return {cookies: insertMemberSession(installation, memberId), id: memberId};
};
const open = async (actor: Actor | null, artifactId: string) =>
  (await client.api(actor, "POST", `/api/v1/artifacts/${artifactId}/views`)).status;
const read = async (actor: Actor, artifactId: string) => statisticsSchema.parse(
  await (await client.api(actor, "GET", `/api/v1/artifacts/${artifactId}/statistics`)).json(),
);
const visit = async (path: string, headers: Record<string, string>, method = "GET") =>
  (await fetch(new URL(path, server.baseUrl), {headers, method, redirect: "manual"})).status;

test("ADM-012-F: the owner, an API key, and a preview of a public link do not count, and only a manager reads the numbers", async () => {
  const [ana, ben] = await Promise.all([
    client.member("Ana", "ana@example.com"),
    client.member("Ben", "ben@example.com"),
  ]);
  const [anaBrowser, benBrowser] = [inBrowser(ana), inBrowser(ben)];
  const {artifact: {id}} = await client.publish(ana, installation, "Costs", "public_link");

  expect(await open(anaBrowser, id)).toBe(204);
  expect(await open(ben, id)).toBe(204);
  expect(await open(null, id)).toBe(401);
  expect(await open(benBrowser, "art_unknown")).toBe(404);
  // The local API token acts for the person who owns the server.
  const {artifact: {id: agentArtifactId}} = await client.publish(
    {id: "agent", memberId: null, token: installation.apiToken},
    installation,
    "From the agent",
    "account_required",
  );
  expect(await open(client.administrator, agentArtifactId)).toBe(204);
  expect((await read(client.administrator, agentArtifactId)).statistics).toEqual(unused);

  const link = `/artifacts/${id}`;
  expect(await visit(link, browserHeaders, "HEAD")).toBe(302);
  expect(await visit(link, {Accept: "*/*"})).toBe(302);
  expect(await visit(link, {...browserHeaders, "Sec-Purpose": "prefetch"})).toBe(302);
  expect(await visit(link, {...browserHeaders, "Sec-Fetch-Dest": "iframe"})).toBe(302);
  expect(await read(anaBrowser, id)).toEqual({
    statistics: unused,
    viewerActivity: true,
    viewers: [],
  });

  expect(await visit(link, browserHeaders)).toBe(302);
  await open(benBrowser, id);
  await open(benBrowser, id);
  const counted = {people: 1, publicViews: 1, reuses: 0, views: 2};
  const seen = await read(anaBrowser, id);
  expect(seen).toMatchObject({statistics: counted, viewers: [{name: "Ben"}]});
  expect(await read(benBrowser, id)).toEqual({
    statistics: null,
    viewerActivity: true,
    viewers: null,
  });
  const fromTool = async (actor: KeyActor) => toolSchema.parse(
    (await client.mcp(actor, "artifact_get", {artifactId: id})).structured,
  ).statistics;
  expect(await fromTool(ana)).toMatchObject(counted);
  expect(await fromTool(ben)).toBeNull();
});

test("ADM-013-F: a member cannot read the list or change the setting, and hidden names keep the numbers", async () => {
  const [ana, ben] = await Promise.all([
    client.member("Ana", "ana@example.com"),
    client.member("Ben", "ben@example.com"),
  ]);
  const [anaBrowser, benBrowser] = [inBrowser(ana), inBrowser(ben)];
  const {artifact: {id}} = await client.publish(ana, installation, "Costs", "account_required");
  await open(benBrowser, id);

  const change = (actor: Actor | null, body: {readonly viewerActivity: boolean | string}) =>
    client.api(actor, "PUT", administration, body);
  const refused = await Promise.all([
    client.api(benBrowser, "GET", administration),
    client.api(ana, "GET", administration),
    change(benBrowser, {viewerActivity: false}),
    client.api(null, "GET", administration),
    change(client.administrator, {viewerActivity: "no"}),
  ]);
  expect(refused.map(({status}) => status)).toEqual([403, 403, 403, 401, 422]);
  expect((await read(anaBrowser, id)).viewers).toMatchObject([{name: "Ben"}]);

  expect((await change(client.administrator, {viewerActivity: false})).status).toBe(200);
  await open(benBrowser, id);
  expect(await read(anaBrowser, id)).toMatchObject({
    statistics: {people: 1, views: 2},
    viewerActivity: false,
    viewers: null,
  });
  expect((await read(client.administrator, id)).viewers).toBeNull();
  const list = listSchema.parse(
    await (await client.api(client.administrator, "GET", administration)).json(),
  );
  expect(list).toMatchObject({
    artifacts: [{artifactId: id, name: "Costs", people: 1, views: 2}],
    incomplete: false,
    viewerActivity: false,
  });
  expect(JSON.stringify(list)).not.toContain("Ben");
});
