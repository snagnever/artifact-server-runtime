import {afterEach, beforeEach, expect, test} from "vitest";
import {z} from "zod";

import {guideText} from "../../src/mcp/artifact-guide-tool.js";
import {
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
const projectSchema = z.object({project: z.object({id: z.string()}).loose()}).strict();
const textAnswer = z.tuple([z.object({text: z.string(), type: z.literal("text")}).strict()]);
const failureSchema = z.object({error: z.object({code: z.string()}).loose()}).loose();
const page = (color: string) =>
  `<!doctype html><title>Style</title><meta name="description" content="House style"><style>:root{--accent:${color}}</style>`;

let installation: TestInstallation;
let server: RunningTestServer;
let client: RestrictedAccessClient;
let manager: KeyActor;
let ana: KeyActor;

beforeEach(async () => {
  installation = await createTestInstallation();
  server = await startTestServer(installation);
  client = await RestrictedAccessClient.start(server, installation);
  ana = await client.member("Ana", "ana@example.com");
  manager = {...ana, token: installation.apiToken};
});

afterEach(async () => {
  await server.stop();
  await removeTestInstallation(installation);
});

const call = async (actor: KeyActor, name: string, input: RequestBody) => {
  const {isError, structured} = await client.mcp(actor, name, input);
  expect(isError).toBe(false);
  return structured;
};
const refusal = async (actor: KeyActor, input: RequestBody) => {
  const {isError, structured} = await client.mcp(actor, "project_set_design_system", input);
  expect(isError).toBe(true);
  return failureSchema.parse(structured).error.code;
};
const publish = async (actor: KeyActor, name: string) =>
  publishedSchema.parse(await call(actor, "artifact_publish_text", {
    files: [{path: "index.html", text: page("navy")}],
    idempotencyKey: crypto.randomUUID(),
    name,
  })).artifact;
const guide = async (actor: KeyActor, input: RequestBody = {topic: "design"}) =>
  textAnswer.parse(await call(actor, "artifact_guide", input))[0].text;

test("RTM-033-B: the guide names the design system of the project with its current version to each member", async () => {
  const design = guideText("design") ?? "";
  const first = await publish(manager, "House \"style\"\n");
  expect(await guide(ana)).toBe(design);
  expect(await call(manager, "project_set_design_system", {artifactId: first.id}))
    .toMatchObject({artifactId: first.id});
  const notice = await guide(ana);
  expect(notice.endsWith(`\n\n${design}`)).toBe(true);
  expect(notice).toContain(`"artifact":"House \\"style\\""`);
  expect(notice).toContain(`"artifactId":"${first.id}","versionId":"${first.currentVersionId}","entryPath":"index.html","description":"House style"`);
  expect(await guide(ana, {})).toContain(first.id);

  const next = publishedSchema.parse(await call(manager, "artifact_publish_text", {
    artifactId: first.id,
    expectedCurrentVersionId: first.currentVersionId,
    files: [{path: "index.html", text: page("teal")}],
    idempotencyKey: crypto.randomUUID(),
  })).artifact;
  expect(await guide(ana)).toContain(next.currentVersionId);

  const second = await publish(manager, "New style");
  await call(manager, "project_set_design_system", {artifactId: second.id});
  const replaced = await guide(ana);
  expect(replaced).toContain(second.id);
  expect(replaced).not.toContain(first.id);
  await call(manager, "project_set_design_system", {artifactId: null});
  expect(await guide(ana)).toBe(design);
});

test("RTM-033-F: only a manager of projects chooses the design system, and nobody finds one that they cannot read", async () => {
  const design = guideText("design") ?? "";
  const ben = await client.member("Ben", "ben@example.com");
  const style = await publish(ana, "House style");
  expect(await refusal(ana, {artifactId: style.id})).toBe("AUTHORIZATION_DENIED");
  expect(await refusal(manager, {artifactId: "art_unknown"})).toBe("ARTIFACT_NOT_FOUND");
  expect(await guide(ana)).toBe(design);

  await call(manager, "project_set_design_system", {artifactId: style.id});
  await call(ana, "artifact_set_visibility", {
    accessSetting: "restricted",
    artifactId: style.id,
    expectedCurrentVersionId: style.currentVersionId,
    idempotencyKey: crypto.randomUUID(),
  });
  expect(await guide(ben)).toBe(design);
  expect(await guide(ana)).toContain(style.id);

  const {project} = projectSchema.parse(
    await call(manager, "project_create", {name: "Other"}),
  );
  expect(await refusal(manager, {artifactId: style.id, projectId: project.id}))
    .toBe("ARTIFACT_NOT_FOUND");
  await call(ana, "artifact_delete", {
    artifactId: style.id,
    expectedCurrentVersionId: style.currentVersionId,
    idempotencyKey: crypto.randomUUID(),
    projectId: "prj_default",
  });
  expect(await guide(ana)).toBe(design);
});
