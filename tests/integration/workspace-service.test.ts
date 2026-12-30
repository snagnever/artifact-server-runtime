import {createHash, randomUUID} from "node:crypto";

import {CreateBucketCommand, S3Client} from "@aws-sdk/client-s3";
import {
  CLIENT_CAPABILITIES_META_KEY,
  CLIENT_INFO_META_KEY,
  PROTOCOL_VERSION_META_KEY,
} from "@modelcontextprotocol/server";
import {Effect, Redacted} from "effect";
import {afterAll, afterEach, beforeAll, beforeEach, describe, expect, test, vi} from "vitest";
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
import {limitedDatabaseUrl} from "../support/postgres-service-role.js";
import {
  type RunningStubOidcProvider,
  type StubOidcClaims,
  startStubOidcProvider,
} from "../support/stub-oidc-provider.js";
import {type OpenedPage, send, WorkspaceBrowser} from
  "../support/workspace-browser.js";

const serviceOrigin = "https://example.com";
const accountOrigin = "https://account.example.com";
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
const workspaceChoicesSchema = z.object({
  accountUrl: z.url(),
  workspaces: z.array(z.object({
    current: z.boolean(),
    enterUrl: z.url(),
    name: z.string(),
    title: z.string(),
  }).strict()),
}).strict();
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
  let administrator: StubOidcClaims;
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
    administrator = {...oidcProvider.claims, emailVerified: true};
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

  beforeEach(() => {
    Object.assign(oidcProvider.claims, administrator);
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await Promise.all(closers.splice(0).map((close) => close()));
    await storage.execute(`DO $$ BEGIN
      DELETE FROM workspace_entry_codes;
      DELETE FROM workspaces;
      DELETE FROM account_sessions;
      DELETE FROM account_logins;
      DELETE FROM accounts;
    END $$`);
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
      // eslint-disable-next-line no-await-in-loop -- Each upload is one insertion.
      await storage.execute(`INSERT INTO staged_uploads
        SELECT (jsonb_populate_record(
          staged_uploads, jsonb_build_object('installation_id', '${installationId}')
        )).* FROM staged_uploads WHERE id = '${upload.uploadId}'
          AND installation_id = '${healthyWorkspace.installationId}'`);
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

  test("WSP-005-B: a person signs up, owns the new workspace, publishes in it, and is a member of a second one", async () => {
    const {catalog, port} = await startService({signUp: true});
    const ana = signInAs("ana");
    const browser = new WorkspaceBrowser(port, "pt-BR,en;q=0.5");
    expect((await browser.open(`${accountOrigin}/`)).text).toContain("Entrar no Artifact Lib");
    const requests = oidcProvider.authorizationRequests().length;
    const empty = await browser.open(`${accountOrigin}/auth/login`);
    expect(empty.url).toBe(`${accountOrigin}/`);
    expect(empty.text).toContain("Você ainda não participa de nenhum workspace.");
    expect(empty.text).toContain(ana);

    const arrived = await createWorkspace(browser, empty, "Acme <Research>", "Acme");
    expect(arrived.url).toBe("https://acme.example.com/review");
    const [created] = await catalog.list();
    expect(created).toMatchObject({
      name: "acme",
      ownerEmail: ana,
      status: "active",
      title: "Acme <Research>",
    });
    if (created === undefined) throw new Error("The catalog has no workspace.");
    const acme = await openSession(port, created, browser);
    expect(await readRole(port, acme.origin, browser)).toBe("owner");
    const projects = await send(port, `${acme.origin}/api/v1/projects`, {
      headers: {Cookie: acme.session.cookies},
    });
    expect(z.object({projects: z.array(z.object({name: z.string()}).loose())}).loose()
      .parse(await projects.json()).projects.map(({name}) => name)).toEqual(["General"]);
    const published = await publish(port, acme, "First report", "public_link");
    expect(await (await send(port, published.links.version)).text())
      .toBe(page("First report"));

    const bruno = signInAs("bruno");
    const beta = await openWorkspace(
      port,
      await catalog.create({name: "beta", now: new Date(), ownerEmail: bruno, title: "Beta"}),
    );
    await admit(port, beta, ana);

    // The same browser of Ana enters the second workspace without a new login.
    const before = oidcProvider.authorizationRequests().length;
    const second = await browser.open(`${beta.origin}/auth/login?returnTo=/`);
    expect(second.url).toBe(`${beta.origin}/review`);
    expect(oidcProvider.authorizationRequests()).toHaveLength(before);
    expect(await readRole(port, beta.origin, browser)).toBe("member");
    expect(await readRole(port, acme.origin, browser)).toBe("owner");
    const home = await browser.open(`${accountOrigin}/`);
    expect(home.text).toContain("Acme &lt;Research&gt;");
    expect(home.text).toContain("acme.example.com · Dono");
    expect(home.text).toContain("beta.example.com · Membro");

    // One address is registered at the provider for all workspaces.
    expect(new Set(oidcProvider.authorizationRequests().slice(requests)
      .map(({redirectUri}) => redirectUri)))
      .toEqual(new Set([`${accountOrigin}/auth/callback`]));
  });

  test("WSP-005-F: a sign-up without a verified address, a second time, or without a membership gives nothing", async () => {
    const {catalog, port} = await startService({signUp: true});
    for (const emailVerified of [null, false]) {
      signInAs("unverified", {emailVerified});
      // eslint-disable-next-line no-await-in-loop -- One person after the other.
      const refused = await new WorkspaceBrowser(port).open(`${accountOrigin}/auth/login`);
      expect(refused.response.status).toBe(403);
      expect(refused.text).toContain("Your email is not verified");
    }
    expect(await storage.rows("SELECT id FROM accounts")).toEqual([]);

    // Two forms at the same time and a third one create one workspace.
    const ana = signInAs("ana");
    const browser = new WorkspaceBrowser(port);
    const home = await browser.open(`${accountOrigin}/auth/login`);
    const attempts = await Promise.all([1, 2].map(() =>
      sendWorkspaceForm(port, browser, home, "Acme", "acme")));
    attempts.push(await sendWorkspaceForm(port, browser, home, "Acme", "acme"));
    expect(attempts.map(({status}) => status)).toEqual([303, 303, 303]);
    await new WorkspaceBrowser(port).open(`${accountOrigin}/auth/login`);
    expect(await countOf("accounts", "email", ana)).toBe(1);
    expect(await countOf("workspaces", "owner_email", ana)).toBe(1);
    expect(await countOf(
      "installation_members JOIN workspaces USING (installation_id)",
      "email",
      ana,
    )).toBe(1);

    // A new login of the same provider does not take the account of an address.
    signInAs("ana", {subject: "subject-another-person"});
    const other = await new WorkspaceBrowser(port).open(`${accountOrigin}/auth/login`);
    expect(other.response.status).toBe(403);
    expect(other.text).toContain("This email already has an account");

    // A person without a membership gets the page of an unknown address.
    signInAs("carol");
    const carol = new WorkspaceBrowser(port);
    const carolHome = await carol.open(`${accountOrigin}/auth/login`);
    const refusals = await Promise.all(["acme", "nobody"].map((name) =>
      carol.open(`${accountOrigin}/enter?workspace=${name}&state=${"s".repeat(43)}&code_challenge=${"c".repeat(43)}`)));
    expect(refusals.map(({response}) => response.status)).toEqual([403, 403]);
    expect(refusals[0]?.text.replaceAll("acme", "nobody")).toBe(refusals[1]?.text);
    const entered = await carol.open("https://acme.example.com/auth/login");
    expect(entered.response.status).toBe(403);
    expect(carol.cookies("https://acme.example.com")).not.toContain("_session=");
    expect(carolHome.text).not.toContain("Acme");

    // A name that the service refuses creates nothing.
    const before = await countInstallations();
    for (const [name, problem] of [
      ["acme", "used"],
      ["www", "reserved"],
      ["no", "invalid"],
    ] as const) {
      // eslint-disable-next-line no-await-in-loop -- Each form is one attempt.
      const refused = await createWorkspace(carol, carolHome, "Carol", name);
      expect(refused.response.status).toBe(422);
      expect(refused.text).toContain(`data-problem="${problem}"`);
    }
    // The last write of a creation fails, so the whole creation has no effect.
    await storage.execute(`CREATE FUNCTION refuse_identity() RETURNS trigger
      LANGUAGE plpgsql AS 'BEGIN RAISE EXCEPTION ''refused by the test''; END'`);
    await storage.execute(`CREATE TRIGGER refuse_identity BEFORE INSERT ON external_identities
      FOR EACH ROW EXECUTE FUNCTION refuse_identity()`);
    const failed = await createWorkspace(carol, carolHome, "Carol", "carol");
    await storage.execute("DROP TRIGGER refuse_identity ON external_identities");
    await storage.execute("DROP FUNCTION refuse_identity");
    expect(failed.response.status).toBe(503);
    expect(failed.text).not.toContain("refused by the test");
    expect(await catalog.list()).toHaveLength(1);
    expect(await countInstallations()).toBe(before);
    expect((await createWorkspace(carol, carolHome, "Carol", "carol")).url)
      .toBe("https://carol.example.com/review");

    // Carol removes Ana from the second workspace. The first one does not change.
    const [, carolWorkspace] = await catalog.list();
    if (carolWorkspace === undefined) throw new Error("The workspace of Carol is absent.");
    const owned = await openSession(port, carolWorkspace, carol);
    const memberId = await admit(port, owned, ana);
    expect((await browser.open(`${owned.origin}/auth/login?returnTo=/`)).url)
      .toBe(`${owned.origin}/review`);
    const deactivated = await send(
      port,
      `${owned.origin}/api/v1/members/${memberId}/deactivate`,
      {headers: mutationHeaders(owned), method: "POST"},
    );
    expect(deactivated.status).toBe(200);
    expect(await readRole(port, owned.origin, browser)).toBeNull();
    expect((await browser.open(`${owned.origin}/auth/login?returnTo=/`)).response.status)
      .toBe(403);
    expect((await browser.open("https://acme.example.com/auth/login?returnTo=/")).url)
      .toBe("https://acme.example.com/review");
    expect(await readRole(port, "https://acme.example.com", browser)).toBe("owner");
  });

  test("WSP-006-B: a person changes the workspace without a login, and one sign-out ends each session of the browser", async () => {
    const {catalog, port} = await startService();
    const ana = signInAs("ana");
    const first = await catalog.create({
      name: "first",
      now: new Date(),
      ownerEmail: ana,
      title: "First team",
    });
    const browser = new WorkspaceBrowser(port);
    await browser.open("https://first.example.com/auth/login");
    // The interface shows no menu for a list with one workspace.
    expect((await readChoices(port, "https://first.example.com", browser)).workspaces)
      .toEqual([{
        current: true,
        enterUrl: "https://first.example.com/auth/login?returnTo=/review",
        name: "first",
        title: "First team",
      }]);

    signInAs("bruno");
    const second = await openWorkspace(port, await catalog.create({
      name: "second",
      now: new Date(),
      ownerEmail: "bruno@example.test",
      title: "Second team",
    }));
    await admit(port, second, ana);
    const choices = await readChoices(port, "https://first.example.com", browser);
    expect(choices.accountUrl).toBe(`${accountOrigin}/`);
    expect(choices.workspaces.map(({current, title}) => [title, current]))
      .toEqual([["First team", true], ["Second team", false]]);
    const logins = oidcProvider.authorizationRequests().length;
    const entered = await browser.open(choices.workspaces[1]?.enterUrl ?? "");
    expect(entered.url).toBe("https://second.example.com/review");
    expect(oidcProvider.authorizationRequests()).toHaveLength(logins);
    expect(await readRole(port, "https://first.example.com", browser)).toBe("owner");
    expect(await readRole(port, "https://second.example.com", browser)).toBe("member");

    signInAs("ana");
    const phone = new WorkspaceBrowser(port);
    await phone.open("https://first.example.com/auth/login");
    // A code that waits during the sign-out gives no session after it.
    const waiting = await browser.open(
      "https://first.example.com/auth/login",
      "https://first.example.com/auth/callback",
    );
    const cookies = ["first", "second"].map((name) => {
      const origin = `https://${name}.example.com`;
      return {origin, value: browser.cookies(origin)};
    });
    expect(await signOut(port, second.origin, browser)).toBe(204);
    const after = await Promise.all(cookies.map(({origin, value}) =>
      send(port, `${origin}/api/v1/session`, {headers: {Cookie: value}})));
    expect(after.map(({status}) => status)).toEqual([401, 401]);
    expect((await browser.open(waiting.url)).response.status).toBeGreaterThanOrEqual(400);
    expect((await browser.open(`${accountOrigin}/`)).text)
      .toContain("Sign in to Artifact Lib");
    expect(await storage.rows(
      `SELECT count(*)::int AS open FROM application_sessions
       WHERE installation_id = '${first.installationId}' AND revoked_at IS NULL`,
    )).toEqual([{open: 1}]);
    // Another browser of the same person continues.
    expect(await readRole(port, "https://first.example.com", phone)).toBe("owner");
    const before = oidcProvider.authorizationRequests().length;
    await browser.open("https://first.example.com/auth/login");
    expect(oidcProvider.authorizationRequests()).toHaveLength(before + 1);
  });

  test("WSP-006-F: a code, a cookie, or a menu gives nothing of another account, workspace, or time", async () => {
    const {catalog, port} = await startService();
    await Promise.all(["first", "second"].map((name) =>
      catalog.create({name, now: new Date(), ownerEmail})));

    // Another browser with the address has no login handshake.
    const browser = new WorkspaceBrowser(port);
    const callback = await callbackOf(browser, "first");
    const thief = new WorkspaceBrowser(port);
    expect((await thief.open(callback)).response.status).toBeGreaterThanOrEqual(400);
    expect(hasSession(thief, "first")).toBe(false);
    await browser.open(callback);
    expect(hasSession(browser, "first")).toBe(true);

    // A code of another workspace, of another login, used, or old has no effect.
    const attempt = async (
      name: string,
      change: (address: string) => Promise<string> | string,
    ) => {
      const next = new WorkspaceBrowser(port);
      const opened = await next.open(await change(await callbackOf(next, name)));
      return [opened.response.status, hasSession(next, name)];
    };
    const foreign = await callbackOf(new WorkspaceBrowser(port), "first");
    const outcomes = [
      await attempt("second", (address) => withCodeOf(address, foreign)),
      await attempt("first", (address) => withCodeOf(address, callback)),
      await attempt("first", async (address) =>
        withCodeOf(address, await callbackOf(new WorkspaceBrowser(port), "first"))),
      await attempt("first", async (address) => {
        await storage.execute(
          "UPDATE workspace_entry_codes SET expires_at = '2020-01-01T00:00:00.000Z'",
        );
        return address;
      }),
    ];
    expect(new Set(outcomes.map((outcome) => JSON.stringify(outcome))).size).toBe(1);
    expect(outcomes[0]?.[0]).toBeGreaterThanOrEqual(400);
    expect(outcomes[0]?.[1]).toBe(false);
    expect(await attempt("first", (address) => address)).toEqual([200, true]);

    // The menu has only the workspaces of the person, and a key has no menu.
    signInAs("bruno");
    const third = await openWorkspace(port, await catalog.create({
      name: "third",
      now: new Date(),
      ownerEmail: "bruno@example.test",
    }));
    const own = await readChoices(port, "https://first.example.com", browser);
    expect(own.workspaces.map(({name}) => name)).toEqual(["first", "second"]);
    const withKey = await send(port, `${third.origin}/api/v1/workspaces`, {
      headers: {Authorization: `Bearer ${third.apiKey}`},
    });
    expect(withKey.status).toBe(403);

    // The cookies of one host are not valid on another.
    const foreignCookies = await send(port, `${third.origin}/api/v1/session`, {
      headers: {Cookie: browser.cookies("https://first.example.com")},
    });
    expect(foreignCookies.status).toBe(401);

    // A person who was removed does not see the workspace and cannot enter it.
    const memberId = await admit(port, third, ownerEmail);
    expect((await readChoices(port, "https://first.example.com", browser)).workspaces)
      .toHaveLength(3);
    expect((await browser.open(`${third.origin}/auth/login`)).response.status).toBe(200);
    await send(port, `${third.origin}/api/v1/members/${memberId}/deactivate`, {
      headers: mutationHeaders(third),
      method: "POST",
    });
    expect((await readChoices(port, "https://first.example.com", browser)).workspaces)
      .toHaveLength(2);
    expect(await readRole(port, third.origin, browser)).toBeNull();
    expect((await browser.open(`${third.origin}/auth/login`)).response.status).toBe(403);
    Object.assign(oidcProvider.claims, administrator);

    // The way back opens only pages of the account host.
    const redirected = await new WorkspaceBrowser(port)
      .open(`${accountOrigin}/auth/login?returnTo=https://attacker.example/`);
    expect(redirected.url).toBe(`${accountOrigin}/`);
  });

  test("the account host accepts a form only from its own page, and no sign-up while it is closed", async () => {
    signInAs("ana");
    const open = await startService({signUp: true});
    const browser = new WorkspaceBrowser(open.port);
    const home = await browser.open(`${accountOrigin}/auth/login`);
    const fields = {csrf: csrfOf(home), name: "acme", title: "Acme"};
    const address = `${accountOrigin}/workspaces`;
    const refused = [
      await browser.submit(address, {...fields, csrf: "0".repeat(64)}),
      await browser.submit(address, fields, "https://other.example.com"),
      await browser.submit(address, fields, "null"),
      await browser.submit(`${accountOrigin}/sign-out`, {csrf: ""}),
    ];
    expect(refused.map(({response}) => response.status)).toEqual([403, 403, 403, 403]);
    expect(await open.catalog.list()).toEqual([]);

    const closed = await startService();
    const visitor = new WorkspaceBrowser(closed.port);
    const closedHome = await visitor.open(`${accountOrigin}/auth/login`);
    expect(closedHome.text).not.toContain("Create workspace");
    const attempt = await visitor.submit(address, {...fields, csrf: csrfOf(closedHome)});
    expect(attempt.response.status).toBe(404);
    expect(attempt.text).toContain("WORKSPACE_NOT_FOUND");
    expect(await closed.catalog.list()).toEqual([]);

    const left = await visitor.submit(`${accountOrigin}/sign-out`, {csrf: csrfOf(closedHome)});
    expect(left.text).toContain("Sign in to Artifact Lib");
    expect(visitor.cookies(accountOrigin)).toBe("");
  });

  test("one account creates a maximum of 5 workspaces", async () => {
    const {catalog, port} = await startService({signUp: true});
    signInAs("ana");
    const browser = new WorkspaceBrowser(port);
    const home = await browser.open(`${accountOrigin}/auth/login`);
    for (let index = 1; index <= 5; index += 1) {
      // eslint-disable-next-line no-await-in-loop -- The order gives the last one.
      const created = await sendWorkspaceForm(port, browser, home, "Team", `team-${index}`);
      expect(created.status).toBe(303);
    }
    const refused = await createWorkspace(browser, home, "Team", "team-6");
    expect(refused.text).toContain('data-problem="limit"');
    expect(await catalog.list()).toHaveLength(5);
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
      title: "Existing",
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
    // The previous version ends here: it has no catalog and no accounts.
    await installation.execute(
      "ALTER TABLE application_sessions DROP COLUMN account_session_digest",
    );
    await installation.execute(
      "DROP TABLE workspace_entry_codes, account_sessions, account_login_attempts, account_logins, workspaces, accounts",
    );
    await installation.execute("DROP TABLE comment_mentions");
    await installation.execute(
      "DROP INDEX versions_content_token, content_sessions_token_digest, installation_members_email",
    );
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
    expect(await installation.rows(
      "SELECT id FROM accounts UNION ALL SELECT installation_id FROM workspaces",
    )).toEqual([]);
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
    await expect(parse({})).resolves
      .toMatchObject({signUp: false, workspacesOrigin: serviceOrigin});
    await expect(parse({ARTIFACT_SERVER_SIGN_UP: "open"})).resolves
      .toMatchObject({signUp: true});
    await expect(parse({ARTIFACT_SERVER_SIGN_UP: "yes"})).rejects
      .toMatchObject({field: "ARTIFACT_SERVER_SIGN_UP"});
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

  /** Make the next logins at the provider the logins of this person. */
  function signInAs(name: string, claims: Partial<StubOidcClaims> = {}): string {
    const email = `${name}@example.test`;
    Object.assign(oidcProvider.claims, administrator, {
      email,
      name,
      subject: `subject-${name}`,
      ...claims,
    });
    return email;
  }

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
    readonly signUp?: boolean;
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
      databaseUrl: Redacted.make(await limitedDatabaseUrl(storage.databaseUrl)),
      documentLimits: defaultDocumentLimits,
      objectStorage,
      origin: serviceOrigin,
      runtimeLifecycle: lifecycle,
      serviceVersion: "0.0.0",
      sessionLifetimeMilliseconds: 60 * 60 * 1_000,
      signUp: false,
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

  async function countOf(table: string, column: string, value: string) {
    const [row] = await storage.rows(
      `SELECT count(*)::int AS found FROM ${table} WHERE ${column} = '${value}'`,
    );
    return row?.["found"];
  }

  async function countInstallations() {
    const [row] = await storage.rows(
      "SELECT count(*)::int AS found FROM artifact_installations",
    );
    return row?.["found"];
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

/** Start a login and stop before the workspace gets the code. */
async function callbackOf(browser: WorkspaceBrowser, name: string): Promise<string> {
  const origin = `https://${name}.example.com`;
  return (await browser.open(`${origin}/auth/login`, `${origin}/auth/callback`)).url;
}

function hasSession(browser: WorkspaceBrowser, name: string): boolean {
  return browser.cookies(`https://${name}.example.com`).includes("_session=");
}

/** The first address with the code of the second one. */
function withCodeOf(address: string, other: string): string {
  const url = new URL(address);
  url.searchParams.set("code", new URL(other).searchParams.get("code") ?? "");
  return url.toString();
}

function csrfOf(home: OpenedPage): string {
  return /name="csrf" type="hidden" value="([^"]+)"/u.exec(home.text)?.[1] ?? "";
}

/** Send the form of the account page and follow it into the new workspace. */
function createWorkspace(
  browser: WorkspaceBrowser,
  home: OpenedPage,
  title: string,
  name: string,
): Promise<OpenedPage> {
  return browser.submit(`${accountOrigin}/workspaces`, {csrf: csrfOf(home), name, title});
}

/** Send the form of the account page and stop at its first answer. */
function sendWorkspaceForm(
  port: number,
  browser: WorkspaceBrowser,
  home: OpenedPage,
  title: string,
  name: string,
): Promise<Response> {
  return send(port, `${accountOrigin}/workspaces`, {
    body: new URLSearchParams({csrf: csrfOf(home), name, title}).toString(),
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Cookie: browser.cookies(accountOrigin),
      Origin: accountOrigin,
    },
    method: "POST",
  });
}

/** Add one person as a member, and return the ID of the member. */
async function admit(port: number, open: OpenWorkspace, email: string): Promise<string> {
  const response = await send(port, `${open.origin}/api/v1/members`, {
    body: JSON.stringify({displayName: "Ana", email, role: "member"}),
    headers: mutationHeaders(open),
    method: "POST",
  });
  expect(response.status).toBe(201);
  return z.object({member: z.object({id: z.string()}).loose()}).loose()
    .parse(await response.json()).member.id;
}

/** Read the workspaces that the menu of one workspace has. */
async function readChoices(port: number, origin: string, browser: WorkspaceBrowser) {
  const response = await send(port, `${origin}/api/v1/workspaces`, {
    headers: {Cookie: browser.cookies(origin)},
  });
  return workspaceChoicesSchema.parse(await response.json());
}

async function signOut(
  port: number,
  origin: string,
  browser: WorkspaceBrowser,
): Promise<number> {
  const response = await send(port, `${origin}/api/v1/session/logout`, {
    headers: mutationHeaders({origin, session: readSession(browser.cookies(origin))}),
    method: "POST",
  });
  return response.status;
}

/** Read the role of the person in one workspace, or null without a session. */
async function readRole(
  port: number,
  origin: string,
  browser: WorkspaceBrowser,
): Promise<string | null> {
  const response = await send(port, `${origin}/api/v1/session`, {
    headers: {Cookie: browser.cookies(origin)},
  });
  if (!response.ok) return null;
  return z.object({principal: z.object({membershipRole: z.string()}).loose()}).loose()
    .parse(await response.json()).principal.membershipRole;
}

/** Sign in as the owner in a browser and create one key for an agent. */
async function openWorkspace(
  port: number,
  workspace: Workspace,
): Promise<OpenWorkspace> {
  const origin = workspaceOrigin(serviceOrigin, workspace.name);
  const browser = new WorkspaceBrowser(port);
  await browser.open(`${origin}/auth/login`);
  return openSession(port, workspace, browser);
}

/** Create one key for an agent in a workspace that the browser entered. */
async function openSession(
  port: number,
  workspace: Workspace,
  browser: WorkspaceBrowser,
): Promise<OpenWorkspace> {
  const origin = workspaceOrigin(serviceOrigin, workspace.name);
  const session = readSession(browser.cookies(origin));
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

function readSession(cookies: string): Session {
  const pairs = cookies.split("; ").filter((pair) => /_(?:session|csrf)=./u.test(pair));
  const csrf = pairs.find((pair) => pair.includes("_csrf="));
  if (csrf === undefined || pairs.length !== 2) {
    throw new Error("The browser has no session of this workspace.");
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
