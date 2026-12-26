import {createHash} from "node:crypto";

import {afterEach, beforeEach, describe, expect, test} from "vitest";
import {z} from "zod";

import {type KeyActor, RestrictedAccessClient, type RequestBody} from "../support/restricted-access.js";
import {
  createTestInstallation,
  removeTestInstallation,
  type RunningTestServer,
  startTestServer,
  type TestInstallation,
} from "../support/runtime-harness.js";

const publishedSchema = z.object({
  artifact: z.object({id: z.string()}).loose(),
  nextStep: z.string().optional(),
  version: z.object({id: z.string()}).loose(),
}).loose();
const planSchema = z.object({
  files: z.array(z.object({uploadUrl: z.url()}).loose()).length(1),
  uploadGrant: z.object({token: z.string()}).loose(),
  uploadId: z.string(),
}).loose();

const page = "<!doctype html><title>Menu</title><p>Soup";

describe("check of the published page", () => {
  let installation: TestInstallation;
  let server: RunningTestServer;
  let agent: KeyActor;
  let client: RestrictedAccessClient;

  beforeEach(async () => {
    installation = await createTestInstallation();
    server = await startTestServer(installation);
    client = await RestrictedAccessClient.start(server, installation);
    agent = await client.issueKey(null, "Publishing agent");
  });

  afterEach(async () => {
    await server.stop();
    await removeTestInstallation(installation);
  });

  const call = async (tool: string, input: RequestBody) => {
    const {isError, structured} = await client.mcp(agent, tool, input);
    expect({isError, structured}).toMatchObject({isError: false});
    return structured;
  };

  const publish = async (path: string, text: string) =>
    publishedSchema.parse(await call("artifact_publish_text", {
      files: [{path, text}],
      idempotencyKey: crypto.randomUUID(),
      name: "Menu",
    }));

  const edit = async (published: z.infer<typeof publishedSchema>, path: string) =>
    publishedSchema.parse(await call("artifact_edit_text", {
      artifactId: published.artifact.id,
      edits: [{newText: "Salad", oldText: "Soup"}],
      expectedCurrentVersionId: published.version.id,
      idempotencyKey: crypto.randomUUID(),
      path,
    }));

  const upload = async () => {
    const bytes = new TextEncoder().encode(page);
    const plan = planSchema.parse(await call("artifact_create_upload", {
      entryPath: "index.html",
      files: [{
        mediaType: "text/html",
        path: "index.html",
        sha256: createHash("sha256").update(bytes).digest("hex"),
        size: bytes.byteLength,
      }],
    }));
    const sent = await fetch(plan.files[0]?.uploadUrl ?? "", {
      body: bytes,
      headers: {authorization: `Bearer ${plan.uploadGrant.token}`},
      method: "PUT",
    });
    expect(sent.ok).toBe(true);
    return publishedSchema.parse(await call("artifact_commit_upload", {
      idempotencyKey: crypto.randomUUID(),
      target: {kind: "new_artifact", name: "Menu"},
      uploadId: plan.uploadId,
    }));
  };

  test("AGT-014-B: each tool that publishes a page asks for a look in a browser", async () => {
    const published = await publish("index.html", page);
    const results = [published, await edit(published, "index.html"), await upload()];
    for (const {nextStep} of results) {
      expect(nextStep).toContain("in a browser before you give the link");
      expect(nextStep).toContain("topic check of artifact_guide");
      expect(nextStep).toContain("tell the user that you did not see the page");
    }
  });

  test("AGT-014-F: other files have no next step, and an edit does not ask for the complete check", async () => {
    const notes = await publish("notes.md", "Soup");
    expect(notes.nextStep).toBeUndefined();
    expect((await edit(notes, "notes.md")).nextStep).toBeUndefined();
    const edited = await edit(await publish("index.html", page), "index.html");
    expect(edited.nextStep).toContain("A correction of text only needs no check.");
    expect(edited.nextStep).not.toContain("400 px");
  });
});
