import {createHash} from "node:crypto";

import {afterEach, beforeEach, expect, test} from "vitest";
import {z} from "zod";

import {iconFromText, iconText, maximumDrawnIconCharacters, readIcon} from "../../src/core/drawn-icon.js";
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
const httpListSchema = z.object({
  artifacts: z.array(z.object({
    artifact: z.object({name: z.string()}).loose(),
    icon: z.string().nullable(),
  }).loose()),
}).loose();
const publishedSchema = z.object({
  artifact: z.object({currentVersionId: z.string(), id: z.string()}).loose(),
  replayed: z.boolean(),
}).loose();
const uploadSchema = z.object({
  files: z.array(z.object({uploadUrl: z.string()}).loose()),
  uploadGrant: z.object({token: z.string()}).loose(),
  uploadId: z.string(),
}).loose();

const drawn = (marks: string) => `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24"
  viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">${marks}</svg>`;
const kite = drawn(`
  <path d="M12 2l7 8-7 9-7-9z"/>
  <circle cx='12' cy='10' r='1.5' fill="currentColor" stroke="none"></circle>`);
const storedKite = "<svg viewBox=\"0 0 24 24\"><path d=\"M12 2l7 8-7 9-7-9z\"/>" +
  "<circle cx=\"12\" cy=\"10\" r=\"1.5\" fill=\"currentColor\" stroke=\"none\"/></svg>";
const page = "<!doctype html><title>Page</title><meta name=\"artifact-icon\" content=\"receipt\"><h1>Page</h1>";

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
const publish = async (input: RequestBody) =>
  publishedSchema.parse(await call("artifact_publish_text", {
    idempotencyKey: crypto.randomUUID(),
    ...input,
  }));
const icons = async () =>
  Object.fromEntries(listSchema.parse(await call("artifact_list", {})).artifacts
    .map(({icon, name}) => [name, icon]));
const httpIcons = async () => {
  const response = await client.api(ana, "GET", "/api/v1/artifacts");
  return Object.fromEntries(httpListSchema.parse(await response.json()).artifacts
    .map(({artifact, icon}) => [artifact.name, icon]));
};

test("RTM-040-B: an agent draws or names an icon when it publishes, or later without a new version", async () => {
  const markdown = [{path: "index.md", text: "# Kites"}];
  const notes = {files: markdown, icon: kite, idempotencyKey: crypto.randomUUID(), name: "Kites"};
  const {artifact: first} = await publish(notes);
  expect((await publish(notes)).replayed).toBe(true);
  expect(await icons()).toEqual({Kites: "drawing"});
  expect(await httpIcons()).toEqual({Kites: storedKite});

  const {artifact: old} = await publish({files: [{path: "index.html", text: page}], name: "Costs"});
  expect(await icons()).toEqual({Costs: "receipt", Kites: "drawing"});
  expect(await call("artifact_set_icon", {artifactId: old.id, icon: kite}))
    .toEqual({artifactId: old.id, icon: "drawing"});
  expect(await call("artifact_get", {artifactId: old.id}))
    .toMatchObject({artifact: {currentVersionId: old.currentVersionId}});

  // A later version keeps the choice, until a call sends another icon.
  const second = await publish({
    artifactId: old.id,
    expectedCurrentVersionId: old.currentVersionId,
    files: [{path: "index.html", text: `${page}<p>More</p>`}],
  });
  expect(await icons()).toMatchObject({Costs: "drawing"});
  await publish({
    artifactId: old.id,
    expectedCurrentVersionId: second.artifact.currentVersionId,
    files: [{path: "index.html", text: `${page}<p>Even more</p>`}],
    icon: "plane",
  });
  expect(await icons()).toMatchObject({Costs: "plane"});
  await call("artifact_set_icon", {artifactId: old.id, icon: null});
  await call("artifact_set_icon", {artifactId: first.id, icon: null});
  expect(await icons()).toEqual({Costs: "receipt", Kites: null});

  const bytes = new TextEncoder().encode("# Uploaded");
  const upload = uploadSchema.parse(await call("artifact_create_upload", {
    entryPath: "index.md",
    files: [{
      mediaType: "text/markdown",
      path: "index.md",
      sha256: createHash("sha256").update(bytes).digest("hex"),
      size: bytes.byteLength,
    }],
  }));
  await Promise.all(upload.files.map(({uploadUrl}) => fetch(uploadUrl, {
    body: bytes,
    headers: {authorization: `Bearer ${upload.uploadGrant.token}`},
    method: "PUT",
  })));
  await call("artifact_commit_upload", {
    icon: kite,
    idempotencyKey: crypto.randomUUID(),
    target: {kind: "new_artifact", name: "Upload"},
    uploadId: upload.uploadId,
  });
  expect(await icons()).toMatchObject({Upload: "drawing"});
});

test("RTM-040-F: a refused icon changes nothing and names its problem, and only a person who can change the artifact can set one", async () => {
  const files = [{path: "index.md", text: "# Notes"}];
  const refusedPublication = await client.mcp(ana, "artifact_publish_text", {
    files,
    icon: drawn("<g><path d=\"M2 2h20\"/></g>"),
    idempotencyKey: crypto.randomUUID(),
    name: "Refused",
  });
  expect(refusedPublication.isError).toBe(true);
  expect(JSON.stringify(refusedPublication)).toContain("An icon cannot have the element g.");
  expect(await icons()).toEqual({});

  const {artifact} = await publish({files, icon: "map", name: "Notes"});
  const unknown = await client.mcp(ana, "artifact_set_icon", {artifactId: artifact.id, icon: "spaceship"});
  expect(unknown.isError).toBe(true);
  expect(JSON.stringify(unknown)).toContain("INVALID_INPUT");
  await call("artifact_set_visibility", {
    accessSetting: "restricted",
    artifactId: artifact.id,
    expectedCurrentVersionId: artifact.currentVersionId,
    idempotencyKey: crypto.randomUUID(),
  });
  const ben = await client.member("Ben", "ben@example.com");
  const hidden = await client.mcp(ben, "artifact_set_icon", {artifactId: artifact.id, icon: "bug"});
  expect(JSON.stringify(hidden)).toContain("ARTIFACT_NOT_FOUND");
  expect(await icons()).toEqual({Notes: "map"});

  const line = "<path d=\"M2 2h20\"/>";
  const refusedIcons = [
    "",
    "<svg/>",
    drawn(""),
    drawn("text"),
    drawn("<!-- note --><path d=\"M2 2h20\"/>"),
    drawn("<script>alert(1)</script>"),
    drawn("<style>*{fill:red}</style>"),
    drawn("<image href=\"https://example.com/a.png\"/>"),
    drawn("<use href=\"#a\"/>"),
    drawn("<foreignObject><p>Hello</p></foreignObject>"),
    drawn("<path d=\"M2 2h20\" onclick=\"alert(1)\"/>"),
    drawn("<path d=\"M2 2h20\" style=\"fill:red\"/>"),
    drawn("<path d=\"M2 2h20\" fill=\"url(https://example.com/a)\"/>"),
    drawn("<path d=\"M2 2h20\" fill=\"#ff0000\"/>"),
    drawn("<path d=\"M2 2h20\" r=\"4\"/>"),
    drawn("<path d=\"url(#a)\"/>"),
    drawn("<path d=\"&#77;2 2h20\"/>"),
    drawn("<path d=\"M2 2h20\">"),
    drawn("<circle cx=\"50%\" cy=\"12\" r=\"4\"/>"),
    drawn("<PATH d=\"M2 2h20\"/>"),
    drawn("<__proto__ d=\"M2 2h20\"/>"),
    `<?xml version="1.0"?>${drawn(line)}`,
    `${drawn(line)}${drawn(line)}`,
    `<svg viewBox="0 0 100 100">${line}</svg>`,
    `<svg viewBox="0 0 24 24" onload="alert(1)">${line}</svg>`,
    `<svg viewBox="0 0 24 24" fill="currentColor">${line}</svg>`,
    drawn(line.repeat(maximumDrawnIconCharacters / line.length + 1)),
  ];
  expect(refusedIcons.filter((refused) => readIcon(refused).kind === "icon")).toEqual([]);

  // The stored form reads as the same icon, and a damaged one gives the letter.
  for (const accepted of [kite, "Receipt"]) {
    const reading = readIcon(accepted);
    if (reading.kind !== "icon") throw new Error(reading.problem);
    expect(iconFromText(iconText(reading.icon))).toEqual(reading.icon);
  }
  expect(iconFromText("<svg onload=\"alert(1)\">")).toBeNull();
});
