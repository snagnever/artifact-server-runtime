import {afterEach, beforeEach, expect, test} from "vitest";
import {z} from "zod";

import {pageHead} from "../../src/application/page-head.js";
import {type KeyActor, type RequestBody, RestrictedAccessClient} from "../support/restricted-access.js";
import {
  createTestInstallation,
  removeTestInstallation,
  type RunningTestServer,
  startTestServer,
  type TestInstallation,
} from "../support/runtime-harness.js";

const listSchema = z.object({
  artifacts: z.array(z.object({description: z.string().nullable(), name: z.string()}).loose()),
}).loose();
const publishedSchema = z.object({
  artifact: z.object({currentVersionId: z.string(), id: z.string()}).loose(),
}).loose();

const pageDescription = (html: string) => pageHead(html).description;
const meta = (content: string) => `<meta name="description" content="${content}">`;
const page = (description: string) =>
  `<!doctype html><title>Plan</title>${meta(description)}<h1>Plan</h1>`;

let installation: TestInstallation;
let server: RunningTestServer;
let client: RestrictedAccessClient;
let ana: KeyActor;

beforeEach(async () => {
  installation = await createTestInstallation();
  server = await startTestServer(installation);
  client = await RestrictedAccessClient.start(server, installation);
  ana = await client.member("Ana", "ana@example.com");
});

afterEach(async () => {
  await server.stop();
  await removeTestInstallation(installation);
});

const call = async (name: string, input: RequestBody) => {
  const {isError, structured} = await client.mcp(ana, name, input);
  expect(isError).toBe(false);
  return structured;
};
const publish = async (name: string, path: string, text: string) =>
  publishedSchema.parse(await call("artifact_publish_text", {
    files: [{path, text}],
    idempotencyKey: crypto.randomUUID(),
    name,
  })).artifact;
const list = async (query: string | null) =>
  listSchema.parse(await call("artifact_list", {query})).artifacts
    .map(({description, name}) => ({description, name}));

test("RTM-032-B: the list returns and searches the description of the current version, also after a new version and a restore", async () => {
  const first = await publish("Network", "index.html", page("Rede do escritório &amp; custos"));
  await publish("Trip", "index.html", page("Hotels in Lisbon"));
  const network = {description: "Rede do escritório & custos", name: "Network"};
  expect(await list("ESCRITÓRIO &")).toEqual([network]);
  expect(await list("lisbon")).toEqual([{description: "Hotels in Lisbon", name: "Trip"}]);

  const second = publishedSchema.parse(await call("artifact_publish_text", {
    artifactId: first.id,
    expectedCurrentVersionId: first.currentVersionId,
    files: [{path: "index.html", text: page("Cables and switches")}],
    idempotencyKey: crypto.randomUUID(),
  })).artifact;
  expect(await list("custos")).toEqual([]);
  expect(await list("switches")).toEqual([{...network, description: "Cables and switches"}]);

  await call("artifact_restore_version", {
    artifactId: first.id,
    expectedCurrentVersionId: second.currentVersionId,
    idempotencyKey: crypto.randomUUID(),
    versionId: first.currentVersionId,
  });
  expect(await list("custos")).toEqual([network]);

  const response = await client.api(ana, "GET", "/api/v1/artifacts?search=custos");
  expect(await response.json()).toMatchObject({
    artifacts: [{artifact: {name: "Network"}, description: network.description}],
  });
});

test("RTM-032-F: a page without a description and text that only looks like one have none, and a long description is cut", async () => {
  await publish("Notes", "index.md", page("Not a page"));
  await publish("Plain", "index.html", "<!doctype html><title>Plain</title>");
  expect(await list(null)).toEqual([
    {description: null, name: "Plain"},
    {description: null, name: "Notes"},
  ]);
  expect(await list("not a page")).toEqual([]);

  for (const hidden of [
    `<!-- ${meta("comment")} -->`,
    `<script>const text = '${meta("script")}';</script>`,
    `<template>${meta("template")}</template>`,
    meta("  "),
    `<meta property="description" content="other">`,
  ]) expect(pageDescription(hidden)).toBeNull();
  expect(pageDescription(`<META content='A "b" &#x1F600;\n &lt;c&gt;' NAME=Description>`))
    .toBe("A \"b\" 😀 <c>");
  const long = pageDescription(meta("word ".repeat(100)));
  expect(Array.from(long ?? "").length).toBeLessThanOrEqual(300);
  expect(long).toMatch(/word…$/u);
  const started = performance.now();
  expect(pageDescription("<meta '\" ".repeat(7_000))).toBeNull();
  expect(performance.now() - started).toBeLessThan(2_000);
});
