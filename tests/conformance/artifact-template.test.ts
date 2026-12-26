import {afterEach, beforeEach, describe, expect, test} from "vitest";
import {z} from "zod";

import {
  errorSchema,
  type KeyActor,
  type RequestBody,
  RestrictedAccessClient,
  unknownArtifactId,
} from "../support/restricted-access.js";
import {
  createTestInstallation,
  removeTestInstallation,
  type RunningTestServer,
  startTestServer,
  type TestInstallation,
} from "../support/runtime-harness.js";

const manifestSchema = z.object({
  digest: z.string(),
  entries: z.array(z.object({path: z.string(), sha256: z.string()}).loose()),
  entryPath: z.string(),
}).loose();
const publishedSchema = z.object({
  artifact: z.object({currentVersionId: z.string(), id: z.string()}).loose(),
  replayed: z.boolean(),
  version: z.object({id: z.string(), number: z.number()}).loose(),
}).loose();
const stateSchema = z.object({
  artifact: z.object({
    accessSetting: z.string(),
    ownerPrincipalId: z.string().nullable(),
    reviewMode: z.string(),
    tags: z.array(z.string()),
  }).loose(),
  current: z.object({manifest: manifestSchema, version: z.object({id: z.string()}).loose()}),
  runtime: z.object({declarationHash: z.string().nullable()}).loose(),
  template: z.object({
    createdFrom: z.object({artifactId: z.string(), versionId: z.string()}).loose().nullable(),
    description: z.string().nullable(),
  }).strict(),
}).loose();
const listSchema = z.object({
  notice: z.string(),
  templates: z.array(z.object({artifactId: z.string(), description: z.string()}).loose()),
});
const templateSchema = z.object({
  description: z.string(),
  manifest: manifestSchema,
  runtime: z.object({declarationHash: z.string().nullable()}).loose(),
  tags: z.array(z.string()),
  versionId: z.string(),
}).loose();

const page = "<!doctype html><title>Retrospective</title><h1>Team</h1>";
const style = "h1 {color: teal}";
const declaration = {
  data: {collections: {notes: {read: "member", write: "author"}}},
  version: 1,
};

const key = () => ({idempotencyKey: crypto.randomUUID()});

describe("artifact templates", () => {
  let installation: TestInstallation;
  let server: RunningTestServer;
  let client: RestrictedAccessClient;
  let ana: KeyActor;
  let ben: KeyActor;

  beforeEach(async () => {
    installation = await createTestInstallation();
    server = await startTestServer(installation);
    client = await RestrictedAccessClient.start(server, installation);
    ana = await client.member("Ana", "ana@example.com");
    ben = await client.member("Ben", "ben@example.com");
  });

  afterEach(async () => {
    await server.stop();
    await removeTestInstallation(installation);
  });

  const call = async (actor: KeyActor, tool: string, input: RequestBody) => {
    const answer = await client.mcp(actor, tool, input);
    if (answer.isError) throw new Error(`${tool}: ${JSON.stringify(answer.structured)}`);
    return answer.structured;
  };
  const refusal = async (actor: KeyActor, tool: string, input: RequestBody) => {
    const {isError, structured} = await client.mcp(actor, tool, input);
    expect(isError).toBe(true);
    return errorSchema.parse(structured).error.code;
  };
  const get = async (actor: KeyActor, artifactId: string) =>
    stateSchema.parse(await call(actor, "artifact_get", {artifactId}));
  const list = async (actor: KeyActor) =>
    listSchema.parse(await call(actor, "template_list", {})).templates;
  const create = async (actor: KeyActor, input: RequestBody) =>
    publishedSchema.parse(await call(actor, "artifact_create_from_template", {
      ...key(),
      ...input,
    }));

  /** Publish a page with a declaration, a document, and a comment. */
  const template = async () => {
    const {artifact, version} = publishedSchema.parse(
      await call(ana, "artifact_publish_text", {
        ...key(),
        files: [{path: "index.html", text: page}, {path: "site.css", text: style}],
        name: "Retrospective",
        reviewMode: "interact",
        tags: ["team", "meeting"],
      }),
    );
    const artifactId = artifact.id;
    await call(ana, "artifact_set_runtime", {
      ...key(),
      artifactId,
      declaration,
      expectedCurrentVersionId: version.id,
    });
    await call(ana, "data_write", {
      ...key(),
      artifactId,
      collection: "notes",
      expectedRevision: 0,
      documentId: "first",
      scope: "shared",
      value: {text: "Only in the template"},
    });
    await call(ana, "comment_create", {
      ...key(),
      artifactId,
      body: "Only in the template",
      versionId: version.id,
    });
    await call(ana, "artifact_set_template", {
      artifactId,
      description: "  A page for a team retrospective.  ",
    });
    return {artifactId, versionId: version.id};
  };

  test("AGT-007-B: a new artifact from a template has its files, declaration, and tags, and the two artifacts change independently", async () => {
    const source = await template();
    expect(await list(ben)).toEqual([expect.objectContaining({
      artifactId: source.artifactId,
      description: "A page for a team retrospective.",
    })]);
    const details = templateSchema.parse(
      await call(ben, "template_get", {artifactId: source.artifactId}),
    );

    const input = {
      ...key(),
      name: "October retrospective",
      templateArtifactId: source.artifactId,
    };
    const created = await create(ben, input);
    expect(created).toMatchObject({replayed: false, version: {number: 1}});
    const copy = await get(ben, created.artifact.id);
    expect(copy.current.manifest).toEqual(details.manifest);
    expect(copy.runtime.declarationHash).toBe(details.runtime.declarationHash);
    expect(copy.runtime.declarationHash).not.toBeNull();
    expect(copy.artifact).toMatchObject({
      accessSetting: "account_required",
      ownerPrincipalId: ben.memberId,
      reviewMode: "interact",
      tags: details.tags,
    });
    expect(copy.template).toEqual({
      createdFrom: expect.objectContaining(source),
      description: null,
    });

    // A change of the template reaches only artifacts that start later.
    const edited = publishedSchema.parse(await call(ana, "artifact_edit_text", {
      ...key(),
      artifactId: source.artifactId,
      edits: [{newText: "<h1>Department</h1>", oldText: "<h1>Team</h1>"}],
      expectedCurrentVersionId: source.versionId,
      path: "index.html",
    }));
    expect(await get(ben, created.artifact.id)).toEqual(copy);
    expect((await get(ana, source.artifactId)).template.description)
      .toBe("A page for a team retrospective.");
    expect(await create(ben, input)).toMatchObject({
      artifact: {id: created.artifact.id},
      replayed: true,
    });

    const own = await create(ben, {
      files: [{path: "site.css", text: "h1 {color: navy}"}, {path: "notes.txt", text: "New"}],
      name: "Own colors",
      templateArtifactId: source.artifactId,
    });
    const ownState = await get(ben, own.artifact.id);
    expect(ownState.template.createdFrom?.versionId).toBe(edited.version.id);
    const digests = new Map(
      ownState.current.manifest.entries.map(({path, sha256}) => [path, sha256]),
    );
    const latest = (await get(ana, source.artifactId)).current.manifest.entries;
    expect([...digests.keys()].toSorted()).toEqual(["index.html", "notes.txt", "site.css"]);
    expect(digests.get("index.html")).toBe(
      latest.find(({path}) => path === "index.html")?.sha256,
    );
    expect(digests.get("site.css")).not.toBe(
      latest.find(({path}) => path === "site.css")?.sha256,
    );

    await call(ana, "artifact_set_template", {
      artifactId: source.artifactId,
      description: null,
    });
    expect(await list(ben)).toEqual([]);
    expect(await create(ben, input)).toMatchObject({replayed: true});
  });

  test("AGT-007-F: a restricted template answers like an unknown artifact, and a new artifact has no data of the template", async () => {
    const source = await template();
    const templateArtifactId = source.artifactId;
    const created = await create(ben, {name: "Copy", templateArtifactId});
    const artifactId = created.artifact.id;
    expect(await call(ben, "data_list", {artifactId, scope: "shared"}))
      .toMatchObject({collections: [{collection: "notes", documentCount: 0}]});
    expect(await call(ben, "comment_list", {artifactId})).toMatchObject({items: []});
    expect((await get(ben, artifactId)).runtime).toMatchObject({
      usage: {documentBytes: 0, documentCount: 0},
    });

    // Only the owner of the artifact changes the mark.
    expect(await refusal(ben, "artifact_set_template", {
      artifactId: templateArtifactId,
      description: "Mine",
    })).toBe("AUTHORIZATION_DENIED");
    expect(await refusal(ben, "template_get", {artifactId})).toBe("TEMPLATE_NOT_FOUND");
    expect(await refusal(ben, "artifact_create_from_template", {
      ...key(),
      name: "Copy of a copy",
      templateArtifactId: artifactId,
    })).toBe("TEMPLATE_NOT_FOUND");
    expect(await refusal(ana, "artifact_set_template", {
      artifactId: templateArtifactId,
      description: "x".repeat(501),
    })).toBe("INVALID_INPUT");

    await call(ana, "artifact_set_visibility", {
      ...key(),
      accessSetting: "restricted",
      artifactId: templateArtifactId,
      expectedCurrentVersionId: source.versionId,
    });
    expect(await list(ana)).toHaveLength(1);
    expect(await list(ben)).toEqual([]);
    const answers = await Promise.all([templateArtifactId, unknownArtifactId].map(
      async (id) => [
        await client.mcp(ben, "template_get", {artifactId: id}),
        await client.mcp(ben, "artifact_create_from_template", {
          ...key(),
          name: "Copy",
          templateArtifactId: id,
        }),
      ],
    ));
    expect(answers[0]).toEqual(answers[1]);
    expect(answers[0]?.[0]).toMatchObject({
      isError: true,
      structured: {error: {code: "ARTIFACT_NOT_FOUND"}},
    });
    // The copy stays, and it does not name a template that Ben cannot read.
    expect((await get(ben, artifactId)).template.createdFrom).toBeNull();

    const reader = await client.issueKey(null, "Reader", ["artifact:read"]);
    expect(await refusal(reader, "artifact_create_from_template", {
      ...key(),
      name: "Copy",
      templateArtifactId,
    })).toBe("AUTHORIZATION_DENIED");
  });
});
