import {createHash} from "node:crypto";
import {mkdtemp, readdir, rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {DatabaseSync} from "node:sqlite";

import {z} from "zod";
import {unstable_dev, type Unstable_DevWorker} from "wrangler";
import {afterAll, beforeAll, describe, expect, it} from "vitest";

const apiToken = "cloudflare-test-api-token-0000000000000001";
const origin = "https://artifacts.example.test";
const contentDomain = "content.example.test";
const uploadPlanSchema = z.object({
  commitUrl: z.url(),
  files: z.array(z.object({
    path: z.string(),
    uploadUrl: z.url(),
  })).length(1),
  uploadId: z.string(),
});
const publicationSchema = z.object({
  artifact: z.object({id: z.string(), reviewMode: z.enum(["annotate", "interact"])}),
  links: z.object({artifact: z.url(), version: z.url()}),
  version: z.object({id: z.string(), number: z.number().int().positive()}),
});
const artifactListSchema = z.object({
  artifacts: z.array(z.object({artifact: z.object({id: z.string()})})),
});
const versionListSchema = z.object({
  versions: z.array(z.object({
    version: z.object({id: z.string(), number: z.number().int().positive()}),
  })),
});
const actionListSchema = z.object({
  actions: z.array(z.object({action: z.string()})),
});
const projectGitHistorySchema = z.object({
  gitHistory: z.object({
    enabled: z.boolean(),
    projectId: z.string(),
    state: z.enum([
      "backfilling",
      "budget-limited",
      "degraded",
      "disabled",
      "ready",
      "waiting",
    ]),
  }).strict(),
}).strict();

let persistPath: string;
let worker: Unstable_DevWorker;

beforeAll(async () => {
  persistPath = await mkdtemp(join(tmpdir(), "artifact-server-cloudflare-"));
  worker = await startWorker(persistPath);
}, 30_000);

afterAll(async () => {
  await worker.stop();
  await rm(persistPath, {force: true, recursive: true});
});

const textDigest = (text: string) =>
  createHash("sha256").update(text).digest("hex");

describe("Cloudflare Worker runtime", () => {
  it("publishes through MCP with an upload grant on D1", async () => {
    const bytes = new TextEncoder().encode("<h1>D1 grant</h1>");
    const plan = await mcpTool("artifact_create_upload", {
      entryPath: "index.html",
      files: [{
        mediaType: "text/html",
        path: "index.html",
        sha256: createHash("sha256").update(bytes).digest("hex"),
        size: bytes.byteLength,
      }],
    }, z.object({
      files: z.array(z.object({uploadUrl: z.string()})).length(1),
      uploadGrant: z.object({token: z.string().startsWith("as_upg_")}),
      uploadId: z.string(),
    }));
    const file = plan.files[0];
    if (file === undefined) throw new Error("The upload plan is empty.");
    const planned = new URL(file.uploadUrl);
    const uploadUrl = `${origin}${planned.pathname}${planned.search}`;
    const putWithGrant = () => worker.fetch(uploadUrl, {
      body: bytes,
      headers: {Authorization: `Bearer ${plan.uploadGrant.token}`},
      method: "PUT",
    });

    expect((await putWithGrant()).status).toBe(200);
    const committed = await mcpTool("artifact_commit_upload", {
      idempotencyKey: "d1-upload-grant-commit",
      target: {
        accessSetting: "account_required",
        kind: "new_artifact",
        name: "D1 grant",
      },
      uploadId: plan.uploadId,
    }, z.object({artifact: z.object({id: z.string()}).loose(), links: z.object({artifact: z.url()}).loose()}).loose());
    expect(new URL(committed.links.artifact).pathname).toBe(`/artifacts/${committed.artifact.id}`);
    expect((await putWithGrant()).status).toBe(409);
  }, 60_000);

  it("serves the page guides as a skill without a file system", async () => {
    const uri = "skill://artifact-design/references/pages.md";
    const [list, file] = await Promise.all([
      mcpRequest("skills/list", {}),
      mcpRequest("resources/read", {uri}, uri),
    ]);
    expect(z.object({skills: z.array(z.object({uri: z.string()}).loose())}).loose()
      .parse(list).skills).toMatchObject([{uri: "skill://artifact-design/SKILL.md"}]);
    expect(z.object({contents: z.array(z.object({text: z.string()}).loose())}).loose()
      .parse(file).contents[0]?.text).toContain("# Pages");
  }, 60_000);

  it("publishes and edits text through MCP on D1 and replays an exact retry", async () => {
    const versionSchema = z.object({
      artifact: z.object({id: z.string()}).loose(),
      replayed: z.boolean(),
      version: z.object({id: z.string(), number: z.number()}).loose(),
    }).loose();
    const created = await mcpTool("artifact_publish_text", {
      files: [
        {path: "index.html", text: "<h1>First</h1>"},
        {path: "site.css", text: "h1{color:red}"},
      ],
      idempotencyKey: "d1-publish-text-create",
      name: "D1 text",
    }, versionSchema);
    const edit = {
      artifactId: created.artifact.id,
      edits: [{newText: "Second", oldText: "First"}],
      expectedCurrentVersionId: created.version.id,
      idempotencyKey: "d1-edit-text-second",
      path: "index.html",
    };
    const edited = await mcpTool("artifact_edit_text", edit, versionSchema);
    expect(edited).toMatchObject({replayed: false, version: {number: 2}});
    expect(await mcpTool("artifact_edit_text", edit, versionSchema))
      .toMatchObject({replayed: true, version: {id: edited.version.id}});
    const {current} = await mcpTool(
      "artifact_get",
      {artifactId: created.artifact.id},
      z.object({
        current: z.object({manifest: z.object({entries: z.array(z.unknown())}).loose()}).loose(),
      }).loose(),
    );
    expect(current.manifest.entries).toMatchObject([
      {path: "index.html", sha256: textDigest("<h1>Second</h1>")},
      {path: "site.css", sha256: textDigest("h1{color:red}")},
    ]);

    // Read a file in two parts, and copy it to another artifact.
    const partSchema = z.object({content: z.string(), nextOffset: z.number().nullable()}).loose();
    const file = {artifactId: created.artifact.id, path: "index.html"};
    const start = await mcpTool("artifact_read_file", {...file, maximumBytes: 5}, partSchema);
    const end = await mcpTool("artifact_read_file", {...file, offset: start.nextOffset}, partSchema);
    expect([start.content, end.content, end.nextOffset]).toEqual(["<h1>S", "econd</h1>", null]);
    const target = await mcpTool("artifact_publish_text", {
      files: [{path: "index.html", text: "<h1>Target</h1>"}],
      idempotencyKey: "d1-publish-text-target",
      name: "D1 copy target",
    }, versionSchema);
    const copy = {
      artifactId: target.artifact.id,
      expectedCurrentVersionId: target.version.id,
      files: [{fromPath: "site.css", toPath: "copied.css"}],
      fromArtifactId: created.artifact.id,
      fromVersionId: edited.version.id,
      idempotencyKey: "d1-copy-files-first",
    };
    const copied = await mcpTool("artifact_copy_files", copy, versionSchema);
    expect(copied).toMatchObject({replayed: false, version: {number: 2}});
    expect(await mcpTool("artifact_copy_files", copy, versionSchema))
      .toMatchObject({replayed: true, version: {id: copied.version.id}});
    expect(await mcpTool(
      "artifact_read_file",
      {artifactId: target.artifact.id, path: "copied.css"},
      partSchema,
    )).toMatchObject({content: "h1{color:red}", nextOffset: null});
  }, 60_000);

  it("ART-012: a populated older D1 schema upgrades saved artifacts and retries to annotate", async () => {
    const source = "<h1>Pre-feature D1 artifact</h1>";
    const upload = await stageFile(source);
    const publicationInput = {target: {accessSetting: "public_link", kind: "new_artifact", name: "Older D1 artifact"}};
    const publish = () => worker.fetch(upload.commitUrl, {
      body: JSON.stringify(publicationInput),
      headers: {...authenticatedJsonHeaders(), "Idempotency-Key": "cloudflare-review-mode-upgrade"},
      method: "POST",
    });
    const committed = await publish();
    expect(committed.status).toBe(201);
    const publication = publicationSchema.parse(await committed.json());
    await worker.stop();
    let downgraded = false;
    const files = await readdir(persistPath, {recursive: true});
    for (const filename of files.filter((file) => file.endsWith(".sqlite"))) {
      const database = new DatabaseSync(join(persistPath, filename));
      try {
        const table = database.prepare("SELECT name FROM sqlite_schema WHERE type = 'table' AND name = 'artifacts'").get();
        if (table === undefined) continue;
        database.exec("ALTER TABLE artifacts DROP COLUMN review_mode; ALTER TABLE idempotency_records DROP COLUMN review_mode; UPDATE artifact_server_schema SET version = 10 WHERE component = 'runtime';");
        for (const tableName of ["idempotency_records", "actions"]) {
          const schema = z.object({sql: z.string()}).parse(database.prepare(
            "SELECT sql FROM sqlite_schema WHERE type = 'table' AND name = ?",
          ).get(tableName));
          const indexes = z.array(z.object({sql: z.string()})).parse(database.prepare(
            "SELECT sql FROM sqlite_schema WHERE type = 'index' AND tbl_name = ? AND sql IS NOT NULL",
          ).all(tableName));
          const legacySchema = schema.sql
            .replace(`CREATE TABLE ${tableName}`, `CREATE TABLE ${tableName}_legacy`)
            .replace("'change_review_mode', ", "");
          expect(legacySchema).not.toContain("change_review_mode");
          database.exec(`${legacySchema}; INSERT INTO ${tableName}_legacy SELECT * FROM ${tableName}; DROP TABLE ${tableName}; ALTER TABLE ${tableName}_legacy RENAME TO ${tableName};`);
          for (const index of indexes) database.exec(index.sql);
        }
        downgraded = true;
      } finally {database.close();}
    }
    expect(downgraded).toBe(true);
    worker = await startWorker(persistPath);
    const replay = await publish();
    expect(replay.status).toBe(200);
    expect(await replay.json()).toMatchObject({artifact: {reviewMode: "annotate"}, replayed: true, version: publication.version});
    const content = await worker.fetch(publication.links.version);
    expect(await content.text()).toBe(source);
  }, 30_000);

  it("ART-012: review mode and historical mutation replay survive D1 restart without changing content", async () => {
    const source = "<h1>Immutable review content</h1>";
    const upload = await stageFile(source);
    const committed = await worker.fetch(upload.commitUrl, {
      body: JSON.stringify({target: {
        accessSetting: "public_link", kind: "new_artifact", name: "Interact review", reviewMode: "interact",
      }}),
      headers: {...authenticatedJsonHeaders(), "Idempotency-Key": "cloudflare-review-mode-publish"},
      method: "POST",
    });
    expect(committed.status).toBe(201);
    const publication = publicationSchema.parse(await committed.json());
    expect(publication.artifact.reviewMode).toBe("interact");
    const changeMode = (reviewMode: "annotate" | "interact", key: string) => worker.fetch(
      `${origin}/api/v1/artifacts/${publication.artifact.id}/review-mode`,
      {
        body: JSON.stringify({expectedCurrentVersionId: publication.version.id, reviewMode}),
        headers: {...authenticatedJsonHeaders(), "Idempotency-Key": key},
        method: "PATCH",
      },
    );
    expect((await changeMode("annotate", "cloudflare-review-mode-first")).status).toBe(200);
    expect((await changeMode("interact", "cloudflare-review-mode-second")).status).toBe(200);
    await worker.stop();
    worker = await startWorker(persistPath);
    const replay = await changeMode("annotate", "cloudflare-review-mode-first");
    expect(replay.status).toBe(200);
    expect(await replay.json()).toMatchObject({artifact: {reviewMode: "annotate"}, replayed: true, version: publication.version});
    const details = await worker.fetch(`${origin}/api/v1/artifacts/${publication.artifact.id}`, {
      headers: {Authorization: `Bearer ${apiToken}`},
    });
    expect(details.status).toBe(200);
    expect(await details.json()).toMatchObject({artifact: {reviewMode: "interact"}, current: {version: publication.version}});
    const content = await worker.fetch(publication.links.version);
    expect(content.status).toBe(200);
    expect(await content.text()).toBe(source);
    const actions = await worker.fetch(`${origin}/api/v1/artifacts/${publication.artifact.id}/actions`, {
      headers: {Authorization: `Bearer ${apiToken}`},
    });
    expect(actionListSchema.parse(await actions.json()).actions.map(({action}) => action).toSorted())
      .toEqual(["change_review_mode", "change_review_mode", "publish"]);
  }, 30_000);

  it("RTM-031: the upgrade for page reports keeps the Review mode that a person chose with the publication", async () => {
    const upload = await stageFile("<h1>For comments</h1>");
    const committed = await worker.fetch(upload.commitUrl, {
      body: JSON.stringify({target: {
        accessSetting: "account_required", kind: "new_artifact", name: "For comments", reviewMode: "annotate",
      }}),
      headers: {...authenticatedJsonHeaders(), "Idempotency-Key": "cloudflare-annotate-publish"},
      method: "POST",
    });
    expect(committed.status).toBe(201);
    const {artifact} = publicationSchema.parse(await committed.json());
    await worker.stop();
    let downgraded = 0;
    const files = await readdir(persistPath, {recursive: true});
    for (const filename of files.filter((file) => file.endsWith(".sqlite"))) {
      const database = new DatabaseSync(join(persistPath, filename));
      try {
        const table = database.prepare("SELECT name FROM sqlite_schema WHERE type = 'table' AND name = 'artifact_page_reports'").get();
        if (table === undefined) continue;
        database.exec("DROP TABLE artifact_page_reports; UPDATE artifact_server_schema SET version = 29 WHERE component = 'runtime';");
        downgraded += 1;
      } finally {database.close();}
    }
    expect(downgraded).toBe(1);
    worker = await startWorker(persistPath);
    const details = await worker.fetch(`${origin}/api/v1/artifacts/${artifact.id}`, {
      headers: {Authorization: `Bearer ${apiToken}`},
    });
    expect(await details.json()).toMatchObject({artifact: {reviewMode: "annotate"}});
  }, 30_000);

  it("RTM-001: a D1 schema from before the runtime upgrades, and a declaration and its retry survive a restart", async () => {
    const upload = await stageFile("<h1>Runtime on D1</h1>");
    const committed = await worker.fetch(upload.commitUrl, {
      body: JSON.stringify({target: {
        accessSetting: "account_required", kind: "new_artifact", name: "D1 runtime",
      }}),
      headers: {...authenticatedJsonHeaders(), "Idempotency-Key": "cloudflare-runtime-publish"},
      method: "POST",
    });
    expect(committed.status).toBe(201);
    const publication = publicationSchema.parse(await committed.json());
    await worker.stop();
    let downgraded = false;
    const files = await readdir(persistPath, {recursive: true});
    for (const filename of files.filter((file) => file.endsWith(".sqlite"))) {
      const database = new DatabaseSync(join(persistPath, filename));
      try {
        const actions = z.object({sql: z.string()}).optional().parse(database.prepare(
          "SELECT sql FROM sqlite_schema WHERE type = 'table' AND name = 'actions'",
        ).get());
        if (actions === undefined) continue;
        const legacyActions = actions.sql
          .replace(/^CREATE TABLE "?actions"?/u, "CREATE TABLE actions_legacy")
          .replace("'change_runtime', ", "")
          .replace("'delete_runtime_document', ", "");
        expect(legacyActions).toMatch(/^CREATE TABLE actions_legacy/u);
        expect(legacyActions).not.toContain("change_runtime");
        database.exec(`
          DROP TABLE artifact_presence;
          DROP TABLE artifact_page_events;
          DROP TABLE artifact_files;
          DROP TABLE artifact_documents;
          DROP TABLE artifact_visitors;
          DROP TABLE artifact_runtime_changes;
          DROP TABLE artifact_runtime;
          ${legacyActions};
          INSERT INTO actions_legacy SELECT * FROM actions;
          DROP TABLE actions;
          ALTER TABLE actions_legacy RENAME TO actions;
          CREATE INDEX actions_artifact_created
            ON actions(project_id, artifact_id, created_at DESC, id DESC);
          UPDATE artifact_server_schema SET version = 12 WHERE component = 'runtime';
        `);
        downgraded = true;
      } finally {database.close();}
    }
    expect(downgraded).toBe(true);
    worker = await startWorker(persistPath);

    const artifactUrl = `${origin}/api/v1/artifacts/${publication.artifact.id}`;
    const votes = {
      data: {collections: {votes: {read: "member", write: "author"}}, personal: false},
      version: 1,
    };
    const setRuntime = (declaration: typeof votes | null, key: string, versionId = publication.version.id) =>
      worker.fetch(`${artifactUrl}/runtime`, {
        body: JSON.stringify({declaration, expectedCurrentVersionId: versionId}),
        headers: {...authenticatedJsonHeaders(), "Idempotency-Key": key},
        method: "PUT",
      });
    const first = await setRuntime(votes, "cloudflare-runtime-first");
    expect(first.status).toBe(200);
    const stored = z.object({declarationHash: z.string()}).loose().parse(await first.json());
    expect(stored).toMatchObject({declaration: votes, replayed: false});
    expect((await setRuntime(null, "cloudflare-runtime-stale", "ver_stale")).status).toBe(409);
    expect((await setRuntime(null, "cloudflare-runtime-first")).status).toBe(409);
    expect((await setRuntime(null, "cloudflare-runtime-second")).status).toBe(200);
    await worker.stop();
    worker = await startWorker(persistPath);
    const replay = await setRuntime(votes, "cloudflare-runtime-first");
    expect(replay.status).toBe(200);
    expect(await replay.json()).toEqual({...stored, replayed: true});
    const headers = {Authorization: `Bearer ${apiToken}`};
    expect(await (await worker.fetch(`${artifactUrl}/runtime`, {headers})).json())
      .toEqual({
        artifactId: publication.artifact.id,
        consent: "not_required",
        declaration: null,
        declarationHash: null,
        emailGranted: false,
        projectFiles: null,
        usage: {
          documentBytes: 0,
          documentCount: 0,
          maximumDocumentBytes: 10 * 1024 * 1024,
          maximumDocumentCount: 500,
        },
        viewer: {manager: true, visitorId: null},
      });
    const actions = await worker.fetch(`${artifactUrl}/actions`, {headers});
    expect(actionListSchema.parse(await actions.json()).actions.map(({action}) => action).toSorted())
      .toEqual(["change_runtime", "change_runtime", "publish"]);
    const deleted = await worker.fetch(artifactUrl, {
      body: JSON.stringify({expectedCurrentVersionId: publication.version.id}),
      headers: {...authenticatedJsonHeaders(), "Idempotency-Key": "cloudflare-runtime-delete"},
      method: "DELETE",
    });
    expect(deleted.status).toBe(200);
    expect((await worker.fetch(`${artifactUrl}/runtime`, {headers})).status).toBe(404);
  }, 30_000);

  it("serves the management application only from its configured origin", async () => {
    const shell = await worker.fetch(`${origin}/review?project=prj_default`);
    const shellHtml = await shell.text();
    if (shell.status !== 200) {
      throw new Error(`Management shell returned ${shell.status}: ${shellHtml}`);
    }
    expect(shell.headers.get("content-type")).toContain("text/html");
    expect(shell.headers.get("cache-control")).toBe("no-cache, must-revalidate");
    expect(shell.headers.get("content-security-policy")).toContain(
      "frame-ancestors 'none'",
    );
    expect(shellHtml).toContain('id="review-root"');

    const scriptPath = /src="(?<path>\/assets\/[^"]+\.js)"/u.exec(shellHtml)
      ?.groups?.["path"];
    if (scriptPath === undefined) {
      throw new Error("The Cloudflare management shell does not reference its script.");
    }
    const script = await worker.fetch(`${origin}${scriptPath}`);
    expect(script.status).toBe(200);
    expect(script.headers.get("content-type")).toContain("javascript");
    expect(script.headers.get("cache-control"))
      .toBe("public, max-age=31536000, immutable");

    const missingApi = await worker.fetch(`${origin}/api/v1/not-a-route`, {
      headers: {Authorization: `Bearer ${apiToken}`},
    });
    expect(missingApi.status).toBe(404);
    expect(missingApi.headers.get("content-type")).toContain("application/json");

    const contentHostRoute = await worker.fetch(
      `https://${"a".repeat(40)}.${contentDomain}/projects`,
    );
    expect(contentHostRoute.status).toBe(404);
    expect(contentHostRoute.headers.get("content-type")).toContain(
      "application/json",
    );
  });

  it("publishes through real local D1 and R2 and survives a Worker restart", async () => {
    const health = await worker.fetch(`${origin}/health`);
    const ready = await worker.fetch(`${origin}/ready`);
    expect(health.status).toBe(200);
    expect(ready.status).toBe(200);
    const scheduled = await worker.fetch(
      `${origin}/__scheduled?cron=${encodeURIComponent("*/15 * * * *")}`,
    );
    expect(scheduled.status).toBe(200);

    const unauthorized = await worker.fetch(`${origin}/api/v1/artifacts`);
    expect(unauthorized.status).toBe(401);

    const historyStatus = await worker.fetch(
      `${origin}/api/v1/projects/prj_default/git-history`,
      {headers: {Authorization: `Bearer ${apiToken}`}},
    );
    expect(historyStatus.status).toBe(200);
    expect(projectGitHistorySchema.parse(await historyStatus.json())).toEqual({
      gitHistory: {
        enabled: false,
        projectId: "prj_default",
        state: "disabled",
      },
    });
    const historyEnable = await worker.fetch(
      `${origin}/api/v1/projects/prj_default/git-history`,
      {
        body: JSON.stringify({confirmEstimate: true, enabled: true}),
        headers: authenticatedJsonHeaders(),
        method: "PUT",
      },
    );
    expect(historyEnable.status).toBe(501);

    const bytes = new TextEncoder().encode("<h1>Cloudflare runtime</h1>");
    const createUpload = await worker.fetch(`${origin}/api/v1/uploads`, {
      body: JSON.stringify({
        entryPath: "index.html",
        files: [{
          mediaType: "text/html; charset=utf-8",
          path: "index.html",
          sha256: createHash("sha256").update(bytes).digest("hex"),
          size: bytes.byteLength,
        }],
      }),
      headers: authenticatedJsonHeaders(),
      method: "POST",
    });
    expect(createUpload.status).toBe(201);
    const uploadPlan = uploadPlanSchema.parse(await createUpload.json());
    const plannedFile = uploadPlan.files[0];
    if (plannedFile === undefined) throw new Error("The upload plan is empty.");

    const uploaded = await worker.fetch(plannedFile.uploadUrl, {
      body: bytes,
      headers: {Authorization: `Bearer ${apiToken}`},
      method: "PUT",
    });
    const uploadedBody = await uploaded.text();
    if (!uploaded.ok) {
      throw new Error(`Cloudflare upload failed with ${uploaded.status}: ${uploadedBody}`);
    }
    expect(uploaded.status).toBe(200);

    const committed = await worker.fetch(uploadPlan.commitUrl, {
      body: JSON.stringify({target: {
        accessSetting: "public_link",
        kind: "new_artifact",
        name: "Cloudflare runtime test",
        tags: ["cloudflare", "qualification"],
      }}),
      headers: {
        ...authenticatedJsonHeaders(),
        "Idempotency-Key": "cloudflare-runtime-publish-1",
      },
      method: "POST",
    });
    expect(committed.status).toBe(201);
    const publication = publicationSchema.parse(await committed.json());

    const rendered = await worker.fetch(publication.links.version);
    expect(rendered.status).toBe(200);
    expect(await rendered.text()).toBe("<h1>Cloudflare runtime</h1>");

    const artifact = await worker.fetch(publication.links.artifact, {
      headers: {Authorization: `Bearer ${apiToken}`},
      redirect: "manual",
    });
    expect(artifact.status).toBe(302);
    expect(artifact.headers.get("location")).toContain(`.${contentDomain}/`);

    await worker.stop();
    worker = await startWorker(persistPath);
    const afterRestart = await worker.fetch(`${origin}/api/v1/artifacts`, {
      headers: {Authorization: `Bearer ${apiToken}`},
    });
    expect(afterRestart.status).toBe(200);
    expect(artifactListSchema.parse(await afterRestart.json()).artifacts)
      .toContainEqual(expect.objectContaining({
        artifact: expect.objectContaining({id: publication.artifact.id}),
      }));

    const competingUploads = await Promise.all([
      stageFile("<h1>Second version A</h1>"),
      stageFile("<h1>Second version B</h1>"),
    ]);
    const competingCommits = await Promise.all(
      competingUploads.map((competingUpload, index) =>
        worker.fetch(competingUpload.commitUrl, {
          body: JSON.stringify({target: {
            artifactId: publication.artifact.id,
            expectedCurrentVersionId: publication.version.id,
            kind: "new_version",
          }}),
          headers: {
            ...authenticatedJsonHeaders(),
            "Idempotency-Key": `cloudflare-runtime-race-${index}`,
          },
          method: "POST",
        })
      ),
    );
    expect(competingCommits.map(({status}) => status).toSorted(
      (left, right) => left - right,
    ))
      .toEqual([201, 409]);

    const versions = await worker.fetch(
      `${origin}/api/v1/artifacts/${publication.artifact.id}/versions`,
      {headers: {Authorization: `Bearer ${apiToken}`}},
    );
    expect(versions.status).toBe(200);
    expect(versionListSchema.parse(await versions.json()).versions)
      .toHaveLength(2);

    // AGT-015 on D1: the upload has one new file, and the page stays.
    const winner = publicationSchema.parse(
      await competingCommits.find(({status}) => status === 201)?.json(),
    );
    const script = await stageFile("print('page')", "generator/build.py", "text/plain");
    const kept = await worker.fetch(script.commitUrl, {
      body: JSON.stringify({target: {
        artifactId: publication.artifact.id,
        expectedCurrentVersionId: winner.version.id,
        keepOtherFiles: true,
        kind: "new_version",
      }}),
      headers: {
        ...authenticatedJsonHeaders(),
        "Idempotency-Key": "cloudflare-runtime-kept-files",
      },
      method: "POST",
    });
    expect(kept.status).toBe(201);
    const keptVersion = publicationSchema.parse(await kept.json());
    const [page, source] = await Promise.all(["", "generator/build.py"].map(
      async (file) =>
        (await worker.fetch(new URL(file, keptVersion.links.version))).text(),
    ));
    expect(page).toContain("<h1>Second version");
    expect(source).toBe("print('page')");

    // AGT-016 on D1 and R2: the generator is private, and its bytes come back.
    const generatorUrl =
      `${origin}/api/v1/artifacts/${publication.artifact.id}/generator`;
    const generator = await stageFile("print('private')", "private.py", "text/plain");
    const saved = await worker.fetch(generatorUrl, {
      body: JSON.stringify({
        expectedCurrentVersionId: keptVersion.version.id,
        uploadId: generator.uploadId,
      }),
      headers: authenticatedJsonHeaders(),
      method: "PUT",
    });
    expect(saved.status).toBe(200);
    const readBack = await worker.fetch(`${generatorUrl}/content?path=private.py`, {
      headers: {Authorization: `Bearer ${apiToken}`},
    });
    expect(await readBack.json()).toMatchObject({content: "print('private')"});
    expect((await worker.fetch(new URL("private.py", keptVersion.links.version))).status)
      .toBe(404);

    const actions = await worker.fetch(
      `${origin}/api/v1/artifacts/${publication.artifact.id}/actions`,
      {headers: {Authorization: `Bearer ${apiToken}`}},
    );
    expect(actions.status).toBe(200);
    expect(actionListSchema.parse(await actions.json()).actions)
      .toHaveLength(3);
  }, 30_000);
});

async function stageFile(
  source: string,
  path = "index.html",
  mediaType = "text/html; charset=utf-8",
) {
  const bytes = new TextEncoder().encode(source);
  const response = await worker.fetch(`${origin}/api/v1/uploads`, {
    body: JSON.stringify({
      entryPath: path,
      files: [{
        mediaType,
        path,
        sha256: createHash("sha256").update(bytes).digest("hex"),
        size: bytes.byteLength,
      }],
    }),
    headers: authenticatedJsonHeaders(),
    method: "POST",
  });
  expect(response.status).toBe(201);
  const uploadPlan = uploadPlanSchema.parse(await response.json());
  const plannedFile = uploadPlan.files[0];
  if (plannedFile === undefined) throw new Error("The upload plan is empty.");
  const uploaded = await worker.fetch(plannedFile.uploadUrl, {
    body: bytes,
    headers: {Authorization: `Bearer ${apiToken}`},
    method: "PUT",
  });
  expect(uploaded.status).toBe(200);
  return uploadPlan;
}

function startWorker(persistenceDirectory: string): Promise<Unstable_DevWorker> {
  return unstable_dev("src/worker.ts", {
    bundle: true,
    config: "wrangler.test.jsonc",
    compatibilityDate: "2026-08-15",
    compatibilityFlags: ["nodejs_compat"],
    experimental: {
      d1Databases: [{
        binding: "ARTIFACT_SERVER_D1_DATABASE",
        database_id: "artifact-server-test-d1",
        database_name: "artifact-server-test-d1",
      }],
      disableExperimentalWarning: true,
      disableDevRegistry: true,
      testScheduled: true,
      watch: false,
    },
    inspect: false,
    local: true,
    logLevel: "error",
    persist: true,
    persistTo: persistenceDirectory,
    r2: [{
      binding: "ARTIFACT_SERVER_R2_BUCKET",
      bucket_name: "artifact-server-test-r2",
    }],
    vars: {
      ARTIFACT_SERVER_API_TOKEN: apiToken,
      ARTIFACT_SERVER_BOOTSTRAP_ADMIN_EMAIL:
        "administrator@example.test",
      ARTIFACT_SERVER_CONTENT_DOMAIN: contentDomain,
      ARTIFACT_SERVER_DOCUMENT_COUNT_LIMIT: "500",
      ARTIFACT_SERVER_INSTALLATION_ID: "cloudflare-runtime-test",
      ARTIFACT_SERVER_OIDC_CLIENT_ID: "cloudflare-worker-test",
      ARTIFACT_SERVER_OIDC_ISSUER: "https://identity.example.test",
      ARTIFACT_SERVER_ORIGIN: origin,
      ARTIFACT_SERVER_QUALIFICATION_MODE: "enabled",
      ARTIFACT_SERVER_REQUEST_LOG_SAMPLE_RATE: "0",
    },
  });
}

function authenticatedJsonHeaders() {
  return {
    Authorization: `Bearer ${apiToken}`,
    "Content-Type": "application/json",
  };
}

interface McpParameters {
  readonly [key: string]: McpParameterValue;
}

type McpParameterValue =
  | boolean
  | number
  | string
  | null
  | readonly McpParameterValue[]
  | McpParameters;

async function mcpTool<T>(
  name: string,
  parameters: McpParameters,
  schema: z.ZodType<T>,
): Promise<T> {
  const result = z.object({
    isError: z.boolean().optional(),
    structuredContent: z.unknown(),
  }).loose().parse(await mcpRequest("tools/call", {arguments: parameters, name}, name));
  expect(result.isError).not.toBe(true);
  return schema.parse(result.structuredContent);
}

/** Send one MCP request; `target` is the tool or the resource that it names. */
async function mcpRequest(method: string, parameters: McpParameters, target?: string) {
  const protocolVersion = "2026-07-28";
  const headers = new Headers({
    Accept: "application/json, text/event-stream",
    Authorization: `Bearer ${apiToken}`,
    "Content-Type": "application/json",
    "MCP-Protocol-Version": protocolVersion,
    "Mcp-Method": method,
  });
  if (target !== undefined) headers.set("Mcp-Name", target);
  const response = await worker.fetch(`${origin}/mcp`, {
    body: JSON.stringify({
      id: crypto.randomUUID(),
      jsonrpc: "2.0",
      method,
      params: {
        _meta: {
          "io.modelcontextprotocol/clientCapabilities": {},
          "io.modelcontextprotocol/clientInfo": {
            name: "artifact-server-cloudflare-test",
            version: "1",
          },
          "io.modelcontextprotocol/protocolVersion": protocolVersion,
        },
        ...parameters,
      },
    }),
    headers: Object.fromEntries(headers),
    method: "POST",
  });
  expect(response.status).toBe(200);
  return z.object({result: z.object({}).loose()}).loose().parse(await response.json()).result;
}
