import {afterEach, beforeEach, expect, test} from "vitest";
import {z} from "zod";

import {pageHead} from "../../src/application/page-head.js";
import {artifactIcons} from "../../src/core/artifact-icon.js";
import {artifactDesignFiles} from "../../src/mcp/artifact-guide-content.js";
import {type KeyActor, type RequestBody, RestrictedAccessClient} from "../support/restricted-access.js";
import {
  createTestInstallation,
  removeTestInstallation,
  type RunningTestServer,
  startTestServer,
  type TestInstallation,
} from "../support/runtime-harness.js";

const listSchema = z.object({
  artifacts: z.array(z.object({icon: z.string().nullable(), name: z.string()}).loose()),
}).loose();
const publishedSchema = z.object({
  artifact: z.object({currentVersionId: z.string(), id: z.string()}).loose(),
}).loose();
const guideSchema = z.array(z.object({text: z.string()}).loose());

const meta = (icon: string) => `<meta name="artifact-icon" content="${icon}">`;
const page = (icon: string) => `<!doctype html><title>Page</title>${meta(icon)}<h1>Page</h1>`;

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
const list = async () =>
  listSchema.parse(await call("artifact_list", {})).artifacts
    .map(({icon, name}) => ({icon, name}));

test("RTM-039-B: the list returns the icon of the current version, also after a new version and a restore, and the guide names each icon", async () => {
  const first = await publish("Expenses", "index.html", page("receipt"));
  expect(await list()).toEqual([{icon: "receipt", name: "Expenses"}]);

  const second = publishedSchema.parse(await call("artifact_publish_text", {
    artifactId: first.id,
    expectedCurrentVersionId: first.currentVersionId,
    files: [{path: "index.html", text: page("plane")}],
    idempotencyKey: crypto.randomUUID(),
  })).artifact;
  expect(await list()).toEqual([{icon: "plane", name: "Expenses"}]);

  await call("artifact_restore_version", {
    artifactId: first.id,
    expectedCurrentVersionId: second.currentVersionId,
    idempotencyKey: crypto.randomUUID(),
    versionId: first.currentVersionId,
  });
  const response = await client.api(ana, "GET", "/api/v1/artifacts");
  expect(await response.json()).toMatchObject({
    artifacts: [{artifact: {name: "Expenses"}, icon: "receipt"}],
  });

  const guide = guideSchema.parse(await call("artifact_guide", {})).map(({text}) => text).join("\n");
  for (const icon of artifactIcons) {
    expect(guide).toMatch(new RegExp(`[ ,]${icon}[,.]`, "u"));
    expect(artifactDesignFiles["SKILL.md"]).toContain(`\`${icon}\``);
    expect(pageHead(page(icon)).icon).toBe(icon);
  }
});

test("RTM-039-F: an unknown name, another file, and a tag that is only text give no icon", async () => {
  await publish("Notes", "index.md", page("receipt"));
  await publish("Unknown", "index.html", page("spaceship"));
  await publish("Plain", "index.html", "<!doctype html><title>Plain</title>");
  expect(await list()).toEqual([
    {icon: null, name: "Plain"},
    {icon: null, name: "Unknown"},
    {icon: null, name: "Notes"},
  ]);

  for (const hidden of [
    `<!-- ${meta("plane")} -->`,
    `<script>const text = '${meta("plane")}';</script>`,
    `<template>${meta("plane")}</template>`,
    meta(""),
    `${meta("spaceship")}${meta("plane")}`,
  ]) expect(pageHead(hidden).icon).toBeNull();
  expect(pageHead("<META content=' Plane ' NAME=Artifact-Icon>").icon).toBe("plane");
});
