import {createHash, randomUUID} from "node:crypto";
import {request} from "node:http";

import {CreateBucketCommand, S3Client} from "@aws-sdk/client-s3";
import {
  CLIENT_CAPABILITIES_META_KEY,
  CLIENT_INFO_META_KEY,
  PROTOCOL_VERSION_META_KEY,
} from "@modelcontextprotocol/server";
import {Effect, Redacted} from "effect";
import {afterAll, afterEach, beforeAll, describe, expect, test, vi} from "vitest";
import {z} from "zod";

import {browserLoginKinds, privateTeamBrowserAccess} from
  "../../src/core/browser-access.js";
import {defaultDocumentLimits} from "../../src/core/artifact-data.js";
import {type Workspace, workspaceOrigin, workspaceStatuses} from
  "../../src/core/workspace.js";
import {serveHttp} from "../../src/external-storage/serve-http.js";
import {startExternalStorageServer} from
  "../../src/external-storage/start-external-storage-server.js";
import {
  createWorkspaceService,
  type WorkspaceService,
  type WorkspaceServiceConfig,
} from "../../src/external-storage/workspace-service.js";
import {createOidcIdentityProvider} from
  "../../src/identity/oidc-identity-provider.js";
import {
  parseCompactRuntimeConfiguration,
  parseExternalStorageRuntimeConfiguration,
  parseWorkspaceServiceConfiguration,
} from "../../src/lifecycle/runtime-configuration.js";
import {createRuntimeLifecycle} from "../../src/lifecycle/runtime-readiness.js";
import {defaultStagingCleanupPolicy} from
  "../../src/lifecycle/staging-cleanup.js";
import {PostgresDatabase} from "../../src/storage/postgres-database.js";
import {requiredPostgresSchemaVersion} from
  "../../src/storage/postgres-migrations.js";
import {PostgresWorkspaceCatalog} from
  "../../src/storage/postgres-workspace-catalog.js";
import type {ObjectStorageProviderFactory} from
  "../../src/storage/object-storage-provider.js";
import {createS3ObjectStorageProviderFactory} from
  "../../src/storage/s3-object-storage.js";
import type {DocumentStorage} from "../support/document-storage.js";
import {createPostgresDocumentStorage} from
  "../support/postgres-document-storage.js";
import {loginHandshakeCookie} from "../support/runtime-harness.js";
import {
  type RunningStubOidcProvider,
  startStubOidcProvider,
} from "../support/stub-oidc-provider.js";

const serviceOrigin = "https://example.com";
const contentDomain = "pages.example.net";
const ownerEmail = "administrator@example.test";
const clientId = "workspace-service";
const bucket = `workspace-service-${randomUUID()}`;
const region = "us-east-1";
const simultaneousWorkspaces = 10;
/** A key with the correct form that no workspace gave to anybody. */
const unknownApiKey = `as_key_key_${"0".repeat(32)}_${"a".repeat(43)}`;

const failureSchema = z.object({
  error: z.object({code: z.string(), message: z.string()}).loose(),
}).loose();
const keySchema = z.object({token: z.string()}).loose();
const uploadSchema = z.object({
  commitUrl: z.url(),
  files: z.array(z.object({uploadUrl: z.url()})).length(1),
  uploadId: z.string(),
}).loose();
const publicationSchema = z.object({
  artifact: z.object({id: z.string(), name: z.string()}).loose(),
  links: z.object({artifact: z.url(), version: z.url()}).loose(),
  version: z.object({contentToken: z.string(), id: z.string()}).loose(),
}).loose();
const artifactListSchema = z.object({
  artifacts: z.array(z.object({
    artifact: z.object({id: z.string(), name: z.string()}).loose(),
  }).loose()),
}).loose();
const openedContentSchema = z.object({bootstrapUrl: z.url()}).loose();

/** The answers that must not differ for two hosts that the service refuses. */
interface FixedAnswer {
  readonly body: string;
  readonly headers: readonly (readonly [string, string])[];
  readonly status: number;
}

interface Session {
  readonly cookies: string;
  readonly csrf: string;
}

interface OpenWorkspace {
  readonly apiKey: string;
  readonly origin: string;
  readonly session: Session;
  readonly workspace: Workspace;
}

interface RunningService {
  readonly catalog: PostgresWorkspaceCatalog;
  readonly port: number;
  readonly service: WorkspaceService;
}

describe.sequential("the workspace service", () => {
  let accessKey: string;
  let endpoint: string;
  let objectStorage: ObjectStorageProviderFactory;
  let oidcProvider: RunningStubOidcProvider;
  let secretKey: string;
  let storage: DocumentStorage & {readonly databaseUrl: string};
  const closers: (() => Promise<void>)[] = [];

  beforeAll(async () => {
    accessKey = requiredVariable("ARTIFACT_SERVER_TEST_S3_ACCESS_KEY");
    secretKey = requiredVariable("ARTIFACT_SERVER_TEST_S3_SECRET_KEY");
    endpoint = requiredVariable("ARTIFACT_SERVER_TEST_S3_ENDPOINT");
    storage = await createPostgresDocumentStorage(
      requiredVariable("ARTIFACT_SERVER_TEST_DATABASE_URL"),
    );
    oidcProvider = await startStubOidcProvider({clientId});
    const client = new S3Client({
      credentials: {accessKeyId: accessKey, secretAccessKey: secretKey},
      endpoint,
      forcePathStyle: true,
      region,
    });
    await client.send(new CreateBucketCommand({Bucket: bucket}));
    client.destroy();
    objectStorage = createS3ObjectStorageProviderFactory({
      accessKeyId: accessKey,
      bucket,
      endpoint,
      forcePathStyle: true,
      region,
      secretAccessKey: Redacted.make(secretKey),
    });
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await Promise.all(closers.splice(0).map((close) => close()));
    await storage.execute("DELETE FROM workspaces");
  });

  afterAll(async () => {
    await oidcProvider.stop();
    await storage.close();
  });

  test("WSP-001-B and WSP-003-B: one process serves 100 workspaces, each at its own host, on a few connections", {
    timeout: 180_000,
  }, async () => {
    const postgresMaxConnections = 5;
    const {catalog, port, service} = await startService({postgresMaxConnections});
    const names = Array.from({length: 100}, (_, index) => `team-${index + 1}`);
    await inParallel(names, (name) =>
      catalog.create({name, now: new Date(), ownerEmail}));
    const connections = watchConnections(storage);
    closers.push(async () => {
      await connections.stop();
    });

    const seen = await inParallel(await catalog.list(), async (workspace) => {
      const open = await openWorkspace(port, workspace);
      const title = `Report of ${workspace.name}`;
      const published = await publish(port, open, title, "public_link");
      await stageUpload(port, open, "An upload without a commit");
      return {
        agent: await mcpArtifactNames(port, open),
        browser: await artifactNames(port, open.origin, {
          Cookie: open.session.cookies,
        }),
        http: await artifactNames(port, open.origin, {
          Authorization: `Bearer ${open.apiKey}`,
        }),
        link: new URL(published.links.artifact).origin,
        page: await (await send(port, published.links.version)).text(),
        title,
        workspace: workspace.name,
      };
    });

    expect(seen).toHaveLength(100);
    expect(seen).toEqual(seen.map(({title, workspace}) => ({
      agent: [title],
      browser: [title],
      http: [title],
      link: `https://${workspace}.example.com`,
      page: page(title),
      title,
      workspace,
    })));

    await storage.execute(
      "UPDATE staged_uploads SET expires_at = '2020-01-01T00:00:00.000Z' WHERE status = 'open'",
    );
    expect(await storage.rows(
      "SELECT count(DISTINCT installation_id)::int AS open FROM staged_uploads WHERE status = 'open'",
    )).toEqual([{open: 100}]);
    expect(await service.cleanupStaging(100)).toEqual({completed: 100, failed: []});
    expect(await storage.rows(
      "SELECT count(*)::int AS open FROM staged_uploads WHERE status = 'open'",
    )).toEqual([{open: 0}]);

    const peak = await connections.stop();
    expect(peak).toBeGreaterThan(1);
    expect(peak).toBeLessThanOrEqual(postgresMaxConnections);
  });

  test("WSP-001-F: only the host selects a workspace, and a credential is valid only at its own", async () => {
    const {catalog, port} = await startService();
    const [first, second] = await openTwo(catalog, port);
    const firstArtifact = await publish(port, first, "First report", "account_required");
    await publish(port, second, "Second report", "account_required");
    const firstHost = new URL(first.origin).host;
    const id = first.workspace.installationId;

    for (const headers of [
      {"X-Forwarded-Host": firstHost},
      {"X-Original-Host": firstHost},
      {Forwarded: `host=${firstHost}`},
      {"X-Artifact-Workspace": first.workspace.name},
      {"X-Artifact-Installation": id},
    ]) {
      // eslint-disable-next-line no-await-in-loop -- Each header is one attempt.
      const names = await artifactNames(port, second.origin, {
        Authorization: `Bearer ${second.apiKey}`,
        ...headers,
      });
      expect(names).toEqual(["Second report"]);
    }
    const listed = await send(
      port,
      `${second.origin}/api/v1/artifacts?workspace=${first.workspace.name}&installationId=${id}`,
      {headers: {Authorization: `Bearer ${second.apiKey}`}},
    );
    expect(await listed.text()).not.toContain("First report");

    const readAt = (origin: string, headers: Readonly<Record<string, string>>) =>
      send(port, `${origin}/api/v1/artifacts/${firstArtifact.artifact.id}`, {headers});
    const foreign = await readAt(second.origin, {
      Authorization: `Bearer ${second.apiKey}`,
    });
    const absent = await send(port, `${second.origin}/api/v1/artifacts/art_unknown`, {
      headers: {Authorization: `Bearer ${second.apiKey}`},
    });
    expect(foreign.status).toBe(404);
    expect(failureSchema.parse(await foreign.json()).error.message)
      .toBe(failureSchema.parse(await absent.json()).error.message);

    // The key and the session of the first workspace are unknown at the second.
    const unknownKey = await readAt(second.origin, {
      Authorization: `Bearer ${unknownApiKey}`,
    });
    const otherKey = await readAt(second.origin, {
      Authorization: `Bearer ${first.apiKey}`,
    });
    expect([otherKey.status, unknownKey.status]).toEqual([401, 401]);
    expect(failureSchema.parse(await otherKey.json()).error.code)
      .toBe(failureSchema.parse(await unknownKey.json()).error.code);
    expect((await readAt(second.origin, {Cookie: first.session.cookies})).status)
      .toBe(401);
    expect((await mcpRequest(port, {...second, apiKey: first.apiKey})).status)
      .toBe(401);
    const upload = await send(port, `${second.origin}/api/v1/uploads`, {
      body: JSON.stringify({...uploadPlan("Text"), installationId: id}),
      headers: {
        Authorization: `Bearer ${first.apiKey}`,
        "Content-Type": "application/json",
      },
      method: "POST",
    });
    expect(upload.status).toBe(401);
    // An upload address of one workspace accepts no file at another.
    const staged = await stageUpload(port, first, "First upload");
    const moved = await send(
      port,
      staged.commitUrl.replace(first.origin, second.origin),
      {
        body: JSON.stringify({target: {
          accessSetting: "account_required",
          kind: "new_artifact",
          name: "Moved",
        }}),
        headers: {
          Authorization: `Bearer ${second.apiKey}`,
          "Content-Type": "application/json",
          "Idempotency-Key": randomUUID(),
        },
        method: "POST",
      },
    );
    expect(moved.status).toBe(404);

    const hosts = ["nobody", "www", "x", "a.first"].map((name) =>
      `https://${name}.example.com/`);
    const refused = await Promise.all([...hosts, `${serviceOrigin}/`].map((url) =>
      fixedAnswer(port, url, first)));
    expect(new Set(refused.map((answer) => JSON.stringify(answer))).size).toBe(1);
    expect(refused[0]).toMatchObject({status: 404});
    expect(refused[0]?.body).toContain("WORKSPACE_NOT_FOUND");

    const before = await catalog.list();
    await expect(catalog.create({name: "www", now: new Date(), ownerEmail}))
      .rejects.toMatchObject({reason: "reserved"});
    await expect(catalog.create({name: "No", now: new Date(), ownerEmail}))
      .rejects.toMatchObject({reason: "invalid"});
    await expect(catalog.create({name: "first", now: new Date(), ownerEmail}))
      .rejects.toMatchObject({reason: "used"});
    expect(await catalog.list()).toEqual(before);
    expect(await storage.rows(
      `SELECT count(*)::int AS orphans FROM artifact_installations AS installation
       WHERE id LIKE 'wsp_%' AND created_at >= '${before[0]?.createdAt}'
         AND NOT EXISTS (SELECT 1 FROM workspaces WHERE installation_id = installation.id)`,
    )).toEqual([{orphans: 0}]);
  });

  test("WSP-002-B: public and private pages of two workspaces open on one content domain", async () => {
    const {catalog, port} = await startService();
    const workspaces = await openTwo(catalog, port);
    for (const open of workspaces) {
      const name = open.workspace.name;
      /* eslint-disable no-await-in-loop -- One workspace after the other. */
      const shared = await publish(port, open, `Public ${name}`, "public_link");
      const closed = await publish(port, open, `Private ${name}`, "account_required");
      for (const {links} of [shared, closed]) {
        expect(new URL(links.version).hostname.endsWith(`.${contentDomain}`)).toBe(true);
      }
      const publicPage = await send(port, shared.links.version);
      expect(await publicPage.text()).toBe(page(`Public ${name}`));
      expect((await send(port, closed.links.version)).status).toBe(401);
      const opened = await openPrivatePage(port, open, closed.artifact.id);
      const privatePage = await send(port, closed.links.version, {
        headers: {Cookie: opened},
      });
      expect(await privatePage.text()).toBe(page(`Private ${name}`));
      const lease = await send(
        port,
        `${open.origin}/api/v1/artifacts/${closed.artifact.id}/versions/${closed.version.id}/preview-leases`,
        {headers: mutationHeaders(open), method: "POST"},
      );
      const leaseUrl = z.object({baseUrl: z.url()}).loose()
        .safeParse(await lease.json());
      expect(lease.status).toBe(201);
      expect(leaseUrl.success).toBe(true);
      const reviewPage = await send(port, leaseUrl.data?.baseUrl ?? "");
      expect(await reviewPage.text()).toContain(`Private ${name}`);
      /* eslint-enable no-await-in-loop */
    }
  });

  test("WSP-002-F: a content session opens no page of another workspace, and a removed one is unknown", async () => {
    const {catalog, port} = await startService({catalogCacheMilliseconds: 0});
    const [first, second] = await openTwo(catalog, port);
    const firstPage = await publish(port, first, "First private", "account_required");
    const secondPage = await publish(port, second, "Second private", "account_required");
    const cookie = await openPrivatePage(port, first, firstPage.artifact.id);

    expect((await send(port, firstPage.links.version, {headers: {Cookie: cookie}})).status)
      .toBe(200);
    const foreign = await send(port, secondPage.links.version, {
      headers: {Cookie: cookie},
    });
    expect(foreign.status).toBe(401);
    expect(await foreign.text()).not.toContain("Second private");

    await catalog.changeStatus("first", workspaceStatuses.removed, new Date());
    const unknown = `https://${"0".repeat(32)}.${contentDomain}/`;
    const answers = await Promise.all([
      firstPage.links.version,
      unknown,
      `https://first.example.com/`,
    ].map((url) => fixedAnswer(port, url, {...first, session: {
      ...first.session,
      cookies: `${first.session.cookies}; ${cookie}`,
    }})));
    expect(answers[0]).toMatchObject({status: 404});
    expect(new Set(answers.map((answer) => JSON.stringify(answer))).size).toBe(1);
    await catalog.changeStatus("first", workspaceStatuses.active, new Date());
    expect((await send(port, firstPage.links.version, {headers: {Cookie: cookie}})).status)
      .toBe(200);
  });

  test("WSP-003-F: a workspace that cannot start or work stops no other and is named in the report", async () => {
    const lines: string[] = [];
    vi.spyOn(console, "log").mockImplementation((line: string) => {
      lines.push(line);
    });
    let brokenStorage = "";
    const {catalog, port, service} = await startService({
      authenticationFor: (origin) => {
        if (origin.includes("//broken.")) throw new Error("No login settings.");
        return origin.includes("//silent.")
          ? new Promise<never>(() => undefined)
          : null;
      },
      objectStorage: {
        create: (installationId) => {
          const provider = objectStorage.create(installationId);
          return installationId !== brokenStorage ? provider : {
            ...provider,
            staging: Object.assign(Object.create(provider.staging), {
              remove: () => Promise.reject(new Error("The storage is broken.")),
            }),
          };
        },
        kind: objectStorage.kind,
      },
      workspaceDeadlineMilliseconds: 1_500,
    });
    const names = ["broken", "damaged", "healthy", "silent"];
    const created = await inParallel(names, (name) =>
      catalog.create({name, now: new Date(), ownerEmail}));
    const [, damagedWorkspace, healthyWorkspace] = created;
    if (damagedWorkspace === undefined || healthyWorkspace === undefined) {
      throw new Error("The catalog did not create the workspaces.");
    }
    brokenStorage = damagedWorkspace.installationId;
    const [damaged, healthy, broken, silent] = await Promise.all([
      openWorkspace(port, damagedWorkspace),
      openWorkspace(port, healthyWorkspace),
      send(port, "https://broken.example.com/api/v1/artifacts"),
      send(port, "https://silent.example.com/api/v1/artifacts"),
    ]);
    expect([broken.status, silent.status]).toEqual([503, 503]);
    expect(await broken.text()).not.toContain("login settings");

    await stageUpload(port, damaged, "Damaged upload");
    const upload = await stageUpload(port, healthy, "Healthy upload");
    // These two never started, so another process left their expired uploads.
    for (const {installationId, name} of created) {
      if (name !== "broken" && name !== "silent") continue;
      for (const [table, id] of [
        ["projects", "prj_default"],
        ["staged_uploads", upload.uploadId],
      ]) {
        // eslint-disable-next-line no-await-in-loop -- The upload needs its project.
        await storage.execute(`INSERT INTO ${table}
          SELECT (jsonb_populate_record(
            ${table}, jsonb_build_object('installation_id', '${installationId}')
          )).* FROM ${table} WHERE id = '${id}'
            AND installation_id = '${healthyWorkspace.installationId}'`);
      }
    }
    await storage.execute(
      "UPDATE staged_uploads SET expires_at = '2020-01-01T00:00:00.000Z' WHERE status = 'open'",
    );
    const report = await service.cleanupStaging(100);
    expect(report.completed).toBe(1);
    expect(report.failed.toSorted()).toEqual(["broken", "damaged", "silent"]);
    expect(await storage.rows(
      `SELECT count(*)::int AS open FROM staged_uploads
       WHERE status = 'open' AND installation_id = '${healthyWorkspace.installationId}'`,
    )).toEqual([{open: 0}]);
    expect(await artifactNames(port, healthy.origin, {
      Authorization: `Bearer ${healthy.apiKey}`,
    })).toEqual([]);
    const logged = lines.join("\n");
    for (const name of ["broken", "damaged", "silent"]) {
      expect(logged).toContain(`"workspace":"${name}"`);
    }
    expect((await send(port, `http://127.0.0.1:${port}/ready`)).status).toBe(200);
  });

  test("WSP-008-B: an installation on Postgres starts on the new version and keeps its members, keys, and links", async () => {
    const installation = await createPostgresDocumentStorage(
      requiredVariable("ARTIFACT_SERVER_TEST_DATABASE_URL"),
    );
    closers.push(() => installation.close());
    const workspace: Workspace = {
      createdAt: "",
      installationId: "existing-installation",
      name: "existing",
      ownerEmail,
      status: "active",
    };
    const origin = workspaceOrigin(serviceOrigin, workspace.name);
    const start = async () => {
      const server = await startExternalStorageServer({
        apiToken: Redacted.make(unknownApiKey),
        applicationOrigin: origin,
        bootstrapAdministratorEmail: ownerEmail,
        browserAccess: privateTeamBrowserAccess(browserLoginKinds.oidc),
        contentDomain,
        databaseUrl: Redacted.make(installation.databaseUrl),
        hostname: "127.0.0.1",
        installationId: workspace.installationId,
        interactiveIdentityProvider: identityProvider(origin),
        objectStorage,
        port: 0,
      });
      return server;
    };
    const old = await start();
    const open = await openWorkspace(old.port, workspace);
    const published = await publish(old.port, open, "Old report", "public_link");
    await old.close();
    // The previous version ends here: it has no catalog and no migration 41.
    await installation.execute("DROP TABLE workspaces");
    await installation.execute("DROP INDEX versions_content_token");
    await installation.execute("DROP INDEX content_sessions_token_digest");
    await installation.execute(
      "DELETE FROM artifact_server_postgres_migrations WHERE migration_id >= 41",
    );
    const migrated = await PostgresDatabase.open({
      maxConnections: 1,
      url: Redacted.make(installation.databaseUrl),
    }, "apply");
    await migrated.close();
    expect(await installation.rows(
      "SELECT max(migration_id) AS version FROM artifact_server_postgres_migrations",
    )).toEqual([{version: requiredPostgresSchemaVersion}]);

    const updated = await start();
    closers.unshift(() => updated.close());
    const {port} = updated;
    expect(await artifactNames(port, origin, {Authorization: `Bearer ${open.apiKey}`}))
      .toEqual(["Old report"]);
    expect(await artifactNames(port, origin, {Cookie: open.session.cookies}))
      .toEqual(["Old report"]);
    expect(await (await send(port, published.links.version)).text())
      .toBe(page("Old report"));
    // A standalone server answers at each host, as it did before.
    expect((await send(port, `http://127.0.0.1:${port}/health`)).status).toBe(200);
    for (const path of ["workspaces", "accounts", "sign-up", "invitations"]) {
      // eslint-disable-next-line no-await-in-loop -- Each path is one attempt.
      const answer = await send(port, `${origin}/api/v1/${path}`, {
        headers: {Authorization: `Bearer ${open.apiKey}`},
      });
      expect(answer.status).toBe(404);
    }
    expect(await installation.rows("SELECT * FROM workspaces")).toEqual([]);
  });

  test("the configuration of the service on Postgres refuses the settings of one installation", async () => {
    const environment = {
      ARTIFACT_SERVER_CONTENT_DOMAIN: contentDomain,
      ARTIFACT_SERVER_DATABASE_URL: storage.databaseUrl,
      ARTIFACT_SERVER_S3_ACCESS_KEY_ID: accessKey,
      ARTIFACT_SERVER_S3_BUCKET: bucket,
      ARTIFACT_SERVER_S3_ENDPOINT: endpoint,
      ARTIFACT_SERVER_S3_REGION: region,
      ARTIFACT_SERVER_S3_SECRET_ACCESS_KEY: secretKey,
      ARTIFACT_SERVER_WORKSPACES_ORIGIN: serviceOrigin,
    };
    const parse = (extra: Readonly<Record<string, string>>) =>
      Effect.runPromise(parseWorkspaceServiceConfiguration({
        environment: {...environment, ...extra},
        hostname: "127.0.0.1",
        port: "8787",
      }));
    await expect(parse({})).resolves.toMatchObject({workspacesOrigin: serviceOrigin});
    await expect(parse({ARTIFACT_SERVER_ORIGIN: serviceOrigin})).rejects
      .toMatchObject({field: "ARTIFACT_SERVER_ORIGIN"});
    await expect(parse({ARTIFACT_SERVER_GIT_HISTORY_PROVIDER: "cloudflare-artifacts"}))
      .rejects.toMatchObject({field: "ARTIFACT_SERVER_GIT_HISTORY_PROVIDER"});
    await expect(Effect.runPromise(parseExternalStorageRuntimeConfiguration({
      environment,
      hostname: "127.0.0.1",
      port: "8787",
    }))).rejects.toMatchObject({field: "ARTIFACT_SERVER_WORKSPACES_ORIGIN"});
    await expect(Effect.runPromise(parseCompactRuntimeConfiguration({
      dataDirectory: "/tmp/not-used",
      environment,
      hostname: "127.0.0.1",
      port: "8787",
    }))).rejects.toMatchObject({field: "ARTIFACT_SERVER_WORKSPACES_ORIGIN"});
  });

  function identityProvider(applicationOrigin: string) {
    return createOidcIdentityProvider({
      applicationOrigin,
      clientId,
      clientSecret: null,
      issuer: oidcProvider.issuer,
      scopes: "openid email profile",
    });
  }

  async function startService(options: {
    readonly authenticationFor?: (origin: string) => Promise<never> | null;
    readonly catalogCacheMilliseconds?: number;
    readonly objectStorage?: ObjectStorageProviderFactory;
    readonly postgresMaxConnections?: number;
    readonly workspaceDeadlineMilliseconds?: number;
  } = {}): Promise<RunningService> {
    const {authenticationFor, ...settings} = options;
    const lifecycle = createRuntimeLifecycle();
    const config: WorkspaceServiceConfig = {
      browserAccess: privateTeamBrowserAccess(browserLoginKinds.oidc),
      completedRequestLogSampleRate: 0,
      contentDomain,
      createAuthentication: async ({applicationOrigin}) => {
        const replaced = authenticationFor?.(applicationOrigin) ?? null;
        if (replaced !== null) return replaced;
        return {interactiveIdentityProvider: identityProvider(applicationOrigin)};
      },
      databaseUrl: Redacted.make(storage.databaseUrl),
      documentLimits: defaultDocumentLimits,
      objectStorage,
      origin: serviceOrigin,
      runtimeLifecycle: lifecycle,
      serviceVersion: "0.0.0",
      sessionLifetimeMilliseconds: 60 * 60 * 1_000,
      stagingCleanupPolicy: {...defaultStagingCleanupPolicy, schedule: "external"},
      ...settings,
    };
    const service = await createWorkspaceService(config);
    const server = await serveHttp({hostname: "127.0.0.1", port: 0}, {
      close: () => service.close(),
      fetch: service.fetch,
      lifecycle,
    });
    const database = await PostgresDatabase.open({
      applicationName: "workspace-catalog-test",
      maxConnections: 1,
      url: Redacted.make(storage.databaseUrl),
    }, "validate");
    closers.push(async () => {
      await server.close();
      await database.close();
    });
    return {
      catalog: new PostgresWorkspaceCatalog(database),
      port: server.port,
      service,
    };
  }

  async function openTwo(
    catalog: PostgresWorkspaceCatalog,
    port: number,
  ): Promise<readonly [OpenWorkspace, OpenWorkspace]> {
    const create = async (name: string) =>
      openWorkspace(port, await catalog.create({name, now: new Date(), ownerEmail}));
    return Promise.all([create("first"), create("second")]);
  }
});

/** Send one request as a proxy does, with the public host in its header. */
function send(
  port: number,
  url: string,
  options: {
    readonly body?: string | Uint8Array;
    readonly headers?: Readonly<Record<string, string>>;
    readonly method?: string;
  } = {},
): Promise<Response> {
  const target = new URL(url);
  return new Promise((resolve, reject) => {
    const outgoing = request({
      agent: false,
      headers: {
        Host: target.host,
        "X-Forwarded-Proto": target.protocol.slice(0, -1),
        ...options.headers,
      },
      hostname: "127.0.0.1",
      method: options.method ?? "GET",
      path: `${target.pathname}${target.search}`,
      port,
    }, (incoming) => {
      const chunks: Uint8Array[] = [];
      incoming.on("data", (chunk: Buffer) => chunks.push(chunk));
      incoming.on("end", () => {
        const headers = new Headers();
        for (let index = 0; index < incoming.rawHeaders.length; index += 2) {
          headers.append(
            incoming.rawHeaders[index] ?? "",
            incoming.rawHeaders[index + 1] ?? "",
          );
        }
        const status = incoming.statusCode ?? 500;
        const empty = status === 204 || status === 304;
        resolve(new Response(empty ? null : Buffer.concat(chunks), {headers, status}));
      });
    });
    outgoing.once("error", reject);
    outgoing.end(options.body);
  });
}

/** Sign in as the owner in a browser and create one key for an agent. */
async function openWorkspace(
  port: number,
  workspace: Workspace,
): Promise<OpenWorkspace> {
  const origin = workspaceOrigin(serviceOrigin, workspace.name);
  const login = await send(port, `${origin}/auth/login`);
  const provider = await fetch(login.headers.get("location") ?? "", {
    redirect: "manual",
  });
  const callback = provider.headers.get("location") ?? "";
  expect(new URL(callback).origin).toBe(origin);
  const signedIn = await send(port, callback, {
    headers: {Cookie: loginHandshakeCookie(login)},
  });
  const session = readSession(signedIn);
  const issued = await send(port, `${origin}/api/v1/api-keys`, {
    body: JSON.stringify({
      capabilities: ["artifact:create", "artifact:read"],
      expiresAt: "2099-01-01T00:00:00.000Z",
      name: "Agent",
    }),
    headers: mutationHeaders({origin, session}),
    method: "POST",
  });
  expect(issued.status).toBe(201);
  const {token} = keySchema.parse(await issued.json());
  return {apiKey: token, origin, session, workspace};
}

function readSession(response: Response): Session {
  const pairs = response.headers.getSetCookie()
    .map((cookie) => cookie.split(";")[0] ?? "")
    .filter((pair) => /_(?:session|csrf)=./u.test(pair));
  const csrf = pairs.find((pair) => pair.includes("_csrf="));
  if (csrf === undefined || pairs.length !== 2) {
    throw new Error(`The login answered ${response.status} without a session.`);
  }
  return {cookies: pairs.join("; "), csrf: csrf.slice(csrf.indexOf("=") + 1)};
}

function mutationHeaders(
  {origin, session}: Pick<OpenWorkspace, "origin" | "session">,
) {
  return {
    "Content-Type": "application/json",
    Cookie: session.cookies,
    Origin: origin,
    "Sec-Fetch-Mode": "cors",
    "Sec-Fetch-Site": "same-origin",
    "X-CSRF-Token": session.csrf,
  };
}

function page(title: string): string {
  return `<!doctype html><title>${title}</title>`;
}

function uploadPlan(title: string) {
  const bytes = new TextEncoder().encode(page(title));
  return {
    entryPath: "index.html",
    files: [{
      mediaType: "text/html; charset=utf-8",
      path: "index.html",
      sha256: createHash("sha256").update(bytes).digest("hex"),
      size: bytes.byteLength,
    }],
  };
}

async function stageUpload(port: number, open: OpenWorkspace, title: string) {
  const authorization = {Authorization: `Bearer ${open.apiKey}`};
  const response = await send(port, `${open.origin}/api/v1/uploads`, {
    body: JSON.stringify(uploadPlan(title)),
    headers: {...authorization, "Content-Type": "application/json"},
    method: "POST",
  });
  const upload = uploadSchema.parse(await response.json());
  const stored = await send(port, upload.files[0]?.uploadUrl ?? "", {
    body: new TextEncoder().encode(page(title)),
    headers: authorization,
    method: "PUT",
  });
  expect(stored.ok).toBe(true);
  return upload;
}

async function publish(
  port: number,
  open: OpenWorkspace,
  name: string,
  accessSetting: "account_required" | "public_link",
) {
  const upload = await stageUpload(port, open, name);
  const response = await send(port, upload.commitUrl, {
    body: JSON.stringify({target: {accessSetting, kind: "new_artifact", name}}),
    headers: {
      Authorization: `Bearer ${open.apiKey}`,
      "Content-Type": "application/json",
      "Idempotency-Key": randomUUID(),
    },
    method: "POST",
  });
  return publicationSchema.parse(await response.json());
}

/** Open a private page as the browser does, and return its cookie. */
async function openPrivatePage(
  port: number,
  open: OpenWorkspace,
  artifactId: string,
): Promise<string> {
  const issued = await send(
    port,
    `${open.origin}/api/v1/artifacts/${artifactId}/content-sessions`,
    {headers: mutationHeaders(open), method: "POST"},
  );
  const {bootstrapUrl} = openedContentSchema.parse(await issued.json());
  const exchanged = await send(port, bootstrapUrl);
  const cookie = exchanged.headers.getSetCookie()[0]?.split(";")[0];
  if (cookie === undefined) throw new Error("The content host set no cookie.");
  return cookie;
}

async function artifactNames(
  port: number,
  origin: string,
  headers: Readonly<Record<string, string>>,
): Promise<readonly string[]> {
  const response = await send(port, `${origin}/api/v1/artifacts`, {headers});
  return artifactListSchema.parse(await response.json()).artifacts
    .map(({artifact}) => artifact.name);
}

function mcpRequest(
  port: number,
  open: Pick<OpenWorkspace, "apiKey" | "origin">,
): Promise<Response> {
  return send(port, `${open.origin}/mcp`, {
    body: JSON.stringify({
      id: randomUUID(),
      jsonrpc: "2.0",
      method: "tools/call",
      params: {
        _meta: {
          [CLIENT_CAPABILITIES_META_KEY]: {},
          [CLIENT_INFO_META_KEY]: {name: "workspace-service-test", version: "1"},
          [PROTOCOL_VERSION_META_KEY]: "2026-07-28",
        },
        arguments: {},
        name: "artifact_list",
      },
    }),
    headers: {
      Accept: "application/json, text/event-stream",
      Authorization: `Bearer ${open.apiKey}`,
      "Content-Type": "application/json",
      "MCP-Protocol-Version": "2026-07-28",
      "Mcp-Method": "tools/call",
      "Mcp-Name": "artifact_list",
      Origin: open.origin,
    },
    method: "POST",
  });
}

async function mcpArtifactNames(
  port: number,
  open: OpenWorkspace,
): Promise<readonly string[]> {
  const response = await mcpRequest(port, open);
  const body = z.object({result: z.object({
    structuredContent: z.object({
      artifacts: z.array(z.object({name: z.string()}).loose()),
    }).loose(),
  }).loose()}).parse(await response.json());
  return body.result.structuredContent.artifacts.map(({name}) => name);
}

/** Read an answer with the credentials of a workspace that the host must ignore. */
async function fixedAnswer(
  port: number,
  url: string,
  open: OpenWorkspace,
): Promise<FixedAnswer> {
  const response = await send(port, url, {headers: {
    Authorization: `Bearer ${open.apiKey}`,
    Cookie: open.session.cookies,
  }});
  return {
    body: await response.text(),
    headers: [...response.headers].filter(([name]) => name !== "date"),
    status: response.status,
  };
}

/**
 * Count the connections in Postgres until the stop. This test opens the two
 * names that the count leaves out, so each other connection is of the service.
 */
function watchConnections(storage: DocumentStorage) {
  let peak = 0;
  let stopped = false;
  const sample = async (): Promise<void> => {
    const [row] = await storage.rows(
      `SELECT count(*)::int AS connections FROM pg_stat_activity
       WHERE datname = current_database() AND application_name NOT IN
         ('artifact-server-inspection', 'workspace-catalog-test')`,
    );
    peak = Math.max(peak, z.number().parse(row?.["connections"]));
    if (stopped) return undefined;
    await new Promise((resolve) => {
      setTimeout(resolve, 100);
    });
    return sample();
  };
  const finished = sample();
  return {
    stop: async () => {
      stopped = true;
      await finished;
      return peak;
    },
  };
}

function inParallel<Item, Result>(
  items: readonly Item[],
  work: (item: Item) => Promise<Result>,
): Promise<Result[]> {
  return Effect.runPromise(Effect.forEach(
    items,
    (item) => Effect.promise(() => work(item)),
    {concurrency: simultaneousWorkspaces},
  ));
}

function requiredVariable(name: string): string {
  const value = process.env[name];
  if (value === undefined) {
    throw new Error("Run this test through pnpm test:external-storage-runtime.");
  }
  return value;
}
