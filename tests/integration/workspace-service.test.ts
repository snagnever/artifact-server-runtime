import {createHash, randomInt, randomUUID} from "node:crypto";

import {CreateBucketCommand, ListObjectsV2Command, S3Client} from "@aws-sdk/client-s3";
import {
  CLIENT_CAPABILITIES_META_KEY,
  CLIENT_INFO_META_KEY,
  PROTOCOL_VERSION_META_KEY,
} from "@modelcontextprotocol/server";
import {Effect, Redacted} from "effect";
import {afterAll, afterEach, beforeAll, beforeEach, describe, expect, test, vi} from "vitest";
import {z} from "zod";

import type {Appearance} from "../../src/core/appearance.js";
import {browserLoginKinds, privateTeamBrowserAccess} from
  "../../src/core/browser-access.js";
import {defaultDocumentLimits} from "../../src/core/artifact-data.js";
import {defaultRequestLimits, type ServiceLimits} from
  "../../src/core/service-limits.js";
import {type Workspace, workspaceOrigin, workspaceStatuses} from
  "../../src/core/workspace.js";
import {serveHttp} from "../../src/external-storage/serve-http.js";
import {startExternalStorageServer} from
  "../../src/external-storage/start-external-storage-server.js";
import {PublicPageControl} from "../../src/external-storage/public-page-control.js";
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
import {defaultStagingCleanupPolicy, type StagingCleanupPolicy} from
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
import {tablesWith} from "../support/stored-text.js";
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
  artifact: z.object({id: z.string(), name: z.string(), projectId: z.string()}).loose(),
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
// These schemas are strict, so an answer with a digest or a secret fails.
const invitationSchema = z.object({
  createdAt: z.string(),
  email: z.string(),
  expiresAt: z.string(),
  id: z.string(),
  invitedBy: z.string(),
  role: z.string(),
}).strict();
const issuedInvitationSchema = z.object({
  invitation: invitationSchema,
  url: z.url(),
}).strict();
const reportSchema = z.object({
  artifactId: z.string(),
  artifactName: z.string(),
  createdAt: z.string(),
  currentVersionId: z.string(),
  details: z.string(),
  id: z.string(),
  projectId: z.string(),
  reason: z.string(),
}).strict();
const publicPageSchema = z.object({pageUrl: z.url(), reportUrl: z.url()}).loose();
type IssuedInvitation = z.infer<typeof issuedInvitationSchema>;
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
      DELETE FROM public_link_reports;
      DELETE FROM workspace_entry_codes;
      DELETE FROM workspace_invitations;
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
    expect(await service.cleanupStaging(100)).toEqual({completed: 100, deleted: [], failed: []});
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

  test("ADM-024: the look of one workspace changes no other one, and the account pages keep the look of the service", async () => {
    const {catalog, port} = await startService({
      defaultAppearance: {color: "#0055aa", theme: "tide"},
    });
    const [first, second] = await openTwo(catalog, port);
    const route = "/api/v1/appearance";
    const read = async ({origin}: OpenWorkspace) =>
      z.object({color: z.string().nullable(), theme: z.string()}).loose()
        .parse(await (await send(port, `${origin}${route}`)).json());
    const change = (open: OpenWorkspace, origin: string) => send(port, `${origin}${route}`, {
      body: JSON.stringify({color: "#1a7f5a", theme: "forest"}),
      headers: mutationHeaders({...open, origin}),
      method: "PUT",
    });

    expect((await change(first, first.origin)).status).toBe(200);
    // The session of an owner is valid only in its own workspace.
    expect((await change(first, second.origin)).status).toBe(401);
    const logo = "<svg xmlns=\"http://www.w3.org/2000/svg\"/>";
    expect((await send(port, `${first.origin}${route}/logos/light`, {
      body: logo,
      headers: mutationHeaders(first),
      method: "PUT",
    })).status).toBe(200);

    expect(await read(first)).toMatchObject({color: "#1a7f5a", theme: "forest"});
    expect(await (await send(port, `${first.origin}${route}/logos/light`)).text()).toBe(logo);
    expect(await read(second)).toMatchObject({
      color: "#0055aa",
      logos: {dark: null, light: null},
      theme: "tide",
    });
    expect((await send(port, `${second.origin}${route}/logos/light`)).status).toBe(404);

    const home = await new WorkspaceBrowser(port).open(`${accountOrigin}/auth/login`);
    expect(home.text).toContain("--action:#0055aa");
    expect(home.text).not.toContain("#1a7f5a");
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

  test("WSP-007-B: an invited person accepts with a new or an existing account and enters the workspace with that role", async () => {
    const {catalog, port} = await startService({signUp: true});
    const acme = await openWorkspace(port, await catalog.create({
      name: "acme", now: new Date(), ownerEmail, title: "Acme <Research>",
    }));

    // A person without an account goes from the invitation to the workspace.
    const invited = await invite(port, acme, "Gabi@Example.test", "administrator");
    expect(invited.invitation).toMatchObject({
      email: "gabi@example.test",
      invitedBy: administrator.name,
      role: "administrator",
    });
    expect(Date.parse(invited.invitation.expiresAt) - Date.parse(invited.invitation.createdAt))
      .toBe(7 * 24 * 60 * 60 * 1_000);
    expect(await waitingEmails(port, acme)).toEqual(["gabi@example.test"]);
    signInAs("gabi");
    const gabi = new WorkspaceBrowser(port, "pt-BR");
    const start = await gabi.open(invited.url);
    expect(start.url).toBe(`${accountOrigin}/invitation`);
    expect(start.text).toContain("Entre com o e-mail que recebeu o convite.");
    expect(start.text).not.toContain("Acme");
    const offer = await gabi.open(`${accountOrigin}/auth/login?returnTo=%2Finvitation`);
    expect(offer.url).toBe(`${accountOrigin}/invitation`);
    expect(offer.text).toContain("<strong>Acme &lt;Research&gt;</strong>");
    expect(offer.text).toContain("<strong>Admin</strong>");
    expect(await countOf("installation_members", "email", "gabi@example.test")).toBe(0);
    const arrived = await acceptInvitation(gabi, offer);
    expect(arrived.url).toBe(`${acme.origin}/review`);
    expect(await readRole(port, acme.origin, gabi)).toBe("administrator");
    expect(await catalog.list()).toHaveLength(1);
    expect(await waitingEmails(port, acme)).toEqual([]);

    // A person with an account and a session needs one click and no login.
    const bruno = signInAs("bruno");
    const beta = await openWorkspace(port, await catalog.create({
      name: "beta", now: new Date(), ownerEmail: bruno, title: "Beta",
    }));
    const second = await invite(port, beta, "gabi@example.test", "member");
    const before = oidcProvider.authorizationRequests().length;
    const joined = await acceptInvitation(gabi, await gabi.open(second.url));
    expect(joined.url).toBe(`${beta.origin}/review`);
    expect(oidcProvider.authorizationRequests()).toHaveLength(before);
    expect(await readRole(port, beta.origin, gabi)).toBe("member");
    expect(await readRole(port, acme.origin, gabi)).toBe("administrator");
  });

  test("WSP-007-F: an invitation that is old, used, cancelled, or for another address gives no access", async () => {
    const {catalog, port} = await startService({signUp: true});
    const [first, second] = await openTwo(catalog, port);
    const carla = signInAs("carla");
    const browser = new WorkspaceBrowser(port);
    await browser.open(`${accountOrigin}/auth/login`);
    const isMember = () => countOf("installation_members", "email", carla);

    // The database and the login attempt have no secret.
    const old = await invite(port, first, carla);
    const secret = new URL(old.url).searchParams.get("token") ?? "";
    expect(secret).toHaveLength(43);
    await new WorkspaceBrowser(port).open(old.url);
    await new WorkspaceBrowser(port).open(
      `${accountOrigin}/auth/login?returnTo=%2Finvitation`,
      `${accountOrigin}/auth/callback`,
    );
    expect(JSON.stringify([
      await storage.rows("SELECT * FROM workspace_invitations"),
      await storage.rows("SELECT * FROM account_login_attempts"),
    ])).not.toContain(secret);

    // Only the last invitation of an address is valid, and only for 7 days.
    const next = await invite(port, first, carla, "administrator");
    expect(await statusOf(browser, old.url)).toBe(404);
    expect(await statusOf(browser, next.url)).toBe(200);
    await storage.execute(
      "UPDATE workspace_invitations SET expires_at = '2020-01-01T00:00:00.000Z'",
    );
    expect(await statusOf(browser, next.url)).toBe(404);
    expect(await waitingEmails(port, first)).toEqual([]);

    // A cancelled one stops also a person who has its page open.
    const cancelled = await invite(port, first, carla);
    const open = await browser.open(cancelled.url);
    expect(await cancelInvitation(port, second, cancelled.invitation.id)).toBe(404);
    expect(await cancelInvitation(port, first, cancelled.invitation.id)).toBe(204);
    expect((await acceptInvitation(browser, open)).response.status).toBe(404);
    expect(await isMember()).toBe(0);

    // A forwarded invitation gives nothing to another address.
    const forwarded = await invite(port, first, carla);
    signInAs("diego");
    const diego = new WorkspaceBrowser(port);
    const home = await diego.open(`${accountOrigin}/auth/login`);
    const refused = await diego.open(forwarded.url);
    expect(refused.response.status).toBe(403);
    expect(refused.text).not.toContain(carla);
    expect(refused.text).not.toContain("first");
    const csrf = csrfOf(home) || csrfOf(await diego.open(`${accountOrigin}/`));
    expect((await diego.submit(`${accountOrigin}/invitation`, {csrf})).response.status).toBe(404);
    expect(await countOf("installation_members", "email", "diego@example.test")).toBe(0);

    // A form of another page does not accept, and one invitation works once.
    const offer = await browser.open(forwarded.url);
    expect((await browser.submit(
      `${accountOrigin}/invitation`, {csrf: csrfOf(offer)}, "https://first.example.com",
    )).response.status).toBe(403);
    expect((await browser.submit(`${accountOrigin}/invitation`, {csrf: "0".repeat(64)}))
      .response.status).toBe(403);
    expect(await isMember()).toBe(0);
    const accepted = await Promise.all([1, 2].map(() => send(port, `${accountOrigin}/invitation`, {
      body: new URLSearchParams({csrf: csrfOf(offer)}).toString(),
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Cookie: browser.cookies(accountOrigin),
        Origin: accountOrigin,
      },
      method: "POST",
    })));
    expect(accepted.map(({status}) => status).toSorted((left, right) => left - right))
      .toEqual([303, 404]);
    expect(await isMember()).toBe(1);
    expect(await statusOf(browser, forwarded.url)).toBe(404);

    // A person in the list gets no invitation, also after a deactivation.
    expect(await inviteStatus(port, first, {email: carla})).toBe(409);
    const [member] = await storage.rows(
      `SELECT id FROM installation_members WHERE email = '${carla}'`,
    );
    const memberId = z.string().parse(member?.["id"]);
    await send(port, `${first.origin}/api/v1/members/${memberId}/deactivate`, {
      headers: mutationHeaders(first), method: "POST",
    });
    expect(await inviteStatus(port, first, {email: carla})).toBe(409);

    // Nobody invites an owner, and neither a member nor a key invites.
    expect(await inviteStatus(port, first, {email: "x@example.test", role: "owner"})).toBe(422);
    expect(await inviteStatus(port, first, {email: "not an address"})).toBe(422);
    const withKey = await send(port, `${first.origin}/api/v1/invitations`, {
      headers: {Authorization: `Bearer ${first.apiKey}`},
    });
    expect(withKey.status).toBe(403);
    signInAs("elisa");
    await admit(port, second, "elisa@example.test");
    const elisa = new WorkspaceBrowser(port);
    await elisa.open(`${second.origin}/auth/login`);
    const asMember = {origin: second.origin, session: readSession(elisa.cookies(second.origin))};
    expect(await inviteStatus(port, asMember, {email: "x@example.test"})).toBe(403);
    expect((await send(port, `${second.origin}/api/v1/invitations`, {
      headers: {Cookie: asMember.session.cookies},
    })).status).toBe(403);

    // An invitation ends with the rights of the person who sent it.
    await storage.execute(
      "UPDATE installation_members SET role = 'administrator' WHERE email = 'elisa@example.test'",
    );
    await elisa.open(`${second.origin}/auth/login`);
    const asAdmin = {origin: second.origin, session: readSession(elisa.cookies(second.origin))};
    const orphan = await invite(port, asAdmin, carla);
    expect(await statusOf(browser, orphan.url)).toBe(200);
    await storage.execute(
      "UPDATE installation_members SET role = 'member' WHERE email = 'elisa@example.test'",
    );
    expect(await statusOf(browser, orphan.url)).toBe(404);
    expect(await waitingEmails(port, second)).toEqual([]);

    // The answer is the same for an address with an account and without one.
    const [known, unknown] = [
      await invite(port, second, "diego@example.test"),
      await invite(port, second, "nobody@example.test"),
    ];
    expect(withoutIdentity(known)).toEqual(withoutIdentity(unknown));

    // A removed workspace accepts nobody.
    await catalog.changeStatus("second", "removed", new Date());
    expect(await statusOf(diego, known.url)).toBe(404);
    Object.assign(oidcProvider.claims, administrator);
  });

  test("one workspace on Postgres has a maximum of 100 invitations that wait", async () => {
    const {catalog, port} = await startService();
    const [first] = await openTwo(catalog, port);
    const {invitation} = await invite(port, first, "first@example.test");
    await storage.execute(`INSERT INTO workspace_invitations
      SELECT installation_id, id || n, n || email, role, secret_digest || n, invited_by,
        created_at, expires_at
      FROM workspace_invitations, generate_series(1, 99) AS n
      WHERE id = '${invitation.id}'`);
    expect(await inviteStatus(port, first, {email: "other@example.test"})).toBe(409);
    // A new invitation of a waiting address replaces the last one.
    expect(await inviteStatus(port, first, {email: "first@example.test"})).toBe(201);
    expect(await waitingEmails(port, first)).toHaveLength(100);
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
    await installation.execute("DROP FUNCTION follow_blob_references CASCADE");
    await installation.execute(
      "DROP TABLE blob_removals, public_link_reports, public_link_blocks, workspace_invitations, workspace_entry_codes, account_sessions, account_login_attempts, account_logins, workspaces, accounts",
    );
    await installation.execute("DROP TABLE comment_mentions");
    await installation.execute(
      "DROP INDEX artifacts_deleted, versions_content_token, content_sessions_token_digest, installation_members_email",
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

  test("WSP-009-B: a visitor without an account reports a public page, and an admin of its workspace blocks the link", async () => {
    const {catalog, port} = await startService();
    const [first, second] = await openTwo(catalog, port);
    const published = await publish(port, first, "False <login>", "public_link");
    const other = await publish(port, second, "Other page", "public_link");

    // The public link opens in the viewer, which has the address of the form.
    const visitor = new WorkspaceBrowser(port, "pt-BR");
    const viewer = await visitor.open(`${published.links.artifact}?path=index.html`);
    expect(viewer.url)
      .toBe(`${first.origin}/view/${published.artifact.id}?path=index.html`);
    const seen = publicPageSchema.parse(await (await send(
      port,
      `${first.origin}/api/v1/public/artifacts/${published.artifact.id}?path=index.html`,
    )).json());
    expect(new URL(seen.pageUrl).pathname).toBe("/index.html");
    const form = await visitor.open(seen.reportUrl);
    expect(form.url.startsWith(`${accountOrigin}/report?page=`)).toBe(true);
    expect(form.text).toContain("Denunciar uma página");
    expect(form.text).toContain(`value="${published.links.artifact}"`);
    expect(form.text).not.toContain("<script");
    expect(form.response.headers.getSetCookie()).toEqual([]);

    const details = "It asks for\r\nthe password of a bank.";
    const sent = await sendReport(visitor, published.links.artifact, {
      details, email: "Visitor@Example.test",
    });
    expect(sent.response.status).toBe(200);
    expect(sent.text).toContain("Recebemos sua denúncia");
    // The address of the content host also names the page.
    expect((await sendReport(visitor, other.links.version)).response.status).toBe(200);

    const [stored, ...rest] = await readReports(port, first);
    expect(rest).toEqual([]);
    expect(stored).toMatchObject({
      artifactId: published.artifact.id,
      artifactName: "False <login>",
      currentVersionId: published.version.id,
      details: "It asks for\nthe password of a bank.",
      reason: "deception",
    });
    expect((await readReports(port, second)).map(({artifactId}) => artifactId))
      .toEqual([other.artifact.id]);

    // The operator sees each workspace, and the email of the visitor.
    const control = await openPageControl();
    const reports = await control.listReports();
    expect(reports.map(({dismissedAt, page: address, reporterEmail, workspace}) =>
      ({address, dismissedAt, reporterEmail, workspace}))
      .toSorted((one, two) => one.workspace.localeCompare(two.workspace))).toEqual([
      {
        address: published.links.artifact,
        dismissedAt: null,
        reporterEmail: "visitor@example.test",
        workspace: "first",
      },
      {
        address: other.links.artifact,
        dismissedAt: null,
        reporterEmail: null,
        workspace: "second",
      },
    ]);

    // The admin closes the first page, and its report leaves the list.
    expect(await closePublicLink(port, first, published)).toBe(200);
    expect(await publicStatuses(port, published)).toEqual([404, 401]);
    expect(await readReports(port, first)).toEqual([]);
    // The other admin keeps the page. The operator still sees the report.
    const [kept] = await readReports(port, second);
    expect(await dismissReport(port, second, kept?.id ?? "")).toBe(204);
    expect(await readReports(port, second)).toEqual([]);
    expect(await control.listReports()).toMatchObject([
      {dismissedAt: expect.any(String), workspace: "second"},
    ]);
    expect(await publicStatuses(port, other)).toEqual([200, 200]);
  });

  test("WSP-009-F: a report tells nothing about a private page, has limits, and belongs to one workspace", async () => {
    const {catalog, port} = await startService();
    const [first, second] = await openTwo(catalog, port);
    const published = await publish(port, first, "Public page", "public_link");
    const secret = await publish(port, first, "Secret page", "account_required");
    const visitor = new WorkspaceBrowser(port);

    // A private page and a page that does not exist have one answer.
    const unknownId = `art_${randomUUID()}`;
    const answers = await Promise.all([
      secret.links.artifact,
      secret.links.version,
      `${first.origin}/artifacts/${unknownId}`,
      `${second.origin}/artifacts/${published.artifact.id}`,
      `https://unknown.example.com/artifacts/${published.artifact.id}`,
      "https://attacker.example.org/",
      "javascript:alert(1)",
      '"><script>alert(1)</script>',
    ].map(async (address) => {
      const answer = await sendReport(visitor, address);
      expect(answer.text).not.toContain("<script");
      const escaped = address.replaceAll('"', "&quot;").replaceAll("<", "&lt;")
        .replaceAll(">", "&gt;");
      return [answer.response.status, answer.text.replace(escaped, "")];
    }));
    expect(new Set(answers.map((answer) => JSON.stringify(answer))).size).toBe(1);
    expect(answers[0]?.[0]).toBe(422);
    expect(answers[0]?.[1]).toContain('data-problem="page"');
    expect(answers[0]?.[1]).not.toContain("Secret page");

    // A wrong form is not stored, and another site cannot send it.
    const address = published.links.artifact;
    expect((await sendReport(visitor, address, {details: "  "})).text)
      .toContain('data-problem="details"');
    expect((await sendReport(visitor, address, {details: "a".repeat(2_001)})).text)
      .toContain('data-problem="details"');
    expect((await sendReport(visitor, address, {email: "nobody"})).text)
      .toContain('data-problem="email"');
    expect((await sendReport(visitor, address, {reason: "unknown"})).response.status).toBe(403);
    expect((await sendReport(visitor, address, {}, first.origin)).response.status).toBe(403);
    expect((await sendReport(visitor, address, {details: "a".repeat(40_000)})).response.status)
      .toBe(413);
    expect(await countReports()).toBe(0);
    // The longest details with the longest characters are correct.
    expect((await sendReport(visitor, address, {details: "\u20ac".repeat(2_000)})).response.status)
      .toBe(200);

    // One page keeps 20 open reports. The visitor does not see the limit.
    const statuses = await Promise.all(Array.from({length: 24}, async () =>
      (await sendReport(visitor, address)).response.status));
    expect(new Set(statuses)).toEqual(new Set([200]));
    expect(await countReports()).toBe(20);

    // Only an admin of this workspace with a login reads and dismisses.
    const [stored] = await readReports(port, first);
    expect(await dismissReport(port, second, stored?.id ?? "")).toBe(404);
    signInAs("olivia");
    await admit(port, first, "olivia@example.test");
    const olivia = new WorkspaceBrowser(port);
    await olivia.open(`${first.origin}/auth/login`);
    const member = {
      origin: first.origin,
      session: readSession(olivia.cookies(first.origin)),
    };
    expect(await dismissReport(port, member, stored?.id ?? "")).toBe(403);
    for (const headers of [
      {Cookie: member.session.cookies},
      {Authorization: `Bearer ${first.apiKey}`},
    ]) {
      // eslint-disable-next-line no-await-in-loop -- Each credential is one attempt.
      const refused = await send(port, `${first.origin}/api/v1/public-link-reports`, {headers});
      expect(refused.status).toBe(403);
    }
    expect(await readReports(port, first)).toHaveLength(20);
  });

  test("AUTH-046: the operator blocks a page of any workspace, and an admin of the workspace cannot end the block", async () => {
    const {catalog, port} = await startService();
    const [first, second] = await openTwo(catalog, port);
    const published = await publish(port, first, "False login", "public_link");
    const kept = await publish(port, second, "Good page", "public_link");
    const control = await openPageControl();

    expect(await control.block(published.links.version)).toEqual({
      artifactId: published.artifact.id,
      blocked: true,
      workspace: "first",
    });
    expect(await publicStatuses(port, published)).toEqual([404, 401]);
    expect(await publicStatuses(port, kept)).toEqual([200, 200]);

    const body = JSON.stringify({
      artifactId: published.artifact.id,
      projectId: published.artifact.projectId,
    });
    const headers = {...mutationHeaders(first), "Idempotency-Key": randomUUID()};
    const ended = await send(
      port,
      `${first.origin}/api/v1/administration/public-links/unblock`,
      {body, headers, method: "POST"},
    );
    expect(ended.status).toBe(403);
    const access = `${first.origin}/api/v1/artifacts/${published.artifact.id}/access?projectId=${published.artifact.projectId}`;
    const open = () => send(port, access, {
      body: JSON.stringify({
        accessSetting: "public_link",
        expectedCurrentVersionId: published.version.id,
      }),
      headers: {...headers, "Idempotency-Key": randomUUID()},
      method: "PATCH",
    });
    const refused = await open();
    expect(refused.status).toBe(403);
    expect(failureSchema.parse(await refused.json()).error).toMatchObject({
      code: "PUBLIC_LINK_BLOCKED",
      message: "The operator of the service blocked the public link of this artifact.",
    });

    expect(await control.unblock(published.links.artifact)).toMatchObject({blocked: false});
    expect((await open()).status).toBe(200);
    expect(await publicStatuses(port, published)).toEqual([200, 200]);
    await expect(control.unblock(published.links.artifact)).rejects
      .toThrow("The operator did not block this page.");
    await expect(control.block("https://first.example.com/artifacts/art_unknown")).rejects
      .toThrow("No active workspace has the page");
  });

  test("WSP-010-B: an owner deletes a workspace, and after 30 days the database and the storage have nothing of it", async () => {
    const {catalog, port, service} = await startService({signUp: true});
    const mara = signInAs("mara");
    const browser = new WorkspaceBrowser(port, "pt-BR");
    await createWorkspace(
      browser, await browser.open(`${accountOrigin}/auth/login`), "Acme <Lab>", "acme",
    );
    const acme = await openSession(port, await workspaceNamed(catalog, "acme"), browser);
    const published = await publish(port, acme, "Acme report", "public_link");
    await comment(port, acme, published, "A comment");
    await sendReport(new WorkspaceBrowser(port), published.links.artifact);
    await stageUpload(port, acme, "Not published");
    const bruno = signInAs("bruno");
    const beta = await openWorkspace(port, await catalog.create({
      name: "beta", now: new Date(), ownerEmail: bruno,
    }));
    const kept = await publish(port, beta, "Beta report", "public_link");
    expect(await countObjects(acme.workspace)).toBe(3);

    // The page asks for the address of the workspace before it closes.
    const home = await browser.open(`${accountOrigin}/`);
    expect(home.text).toContain('href="/delete-workspace?name=acme"');
    const form = await browser.open(`${accountOrigin}/delete-workspace?name=acme`);
    expect(form.text).toContain("<strong>Acme &lt;Lab&gt;</strong> fecha agora");
    expect(form.text).toContain("depois de <strong>30</strong> dias");
    const wrong = await confirmDeletion(browser, form, "beta");
    expect(wrong.response.status).toBe(422);
    expect(wrong.text).toContain('data-problem="confirmation"');
    expect(await publicStatuses(port, published)).toEqual([200, 200]);
    const closed = await confirmDeletion(browser, form, " Acme ");
    expect(closed.url).toBe(`${accountOrigin}/`);
    expect(closed.text).not.toContain("acme.example.com");
    expect((await send(port, `${acme.origin}/api/v1/artifacts`)).status).toBe(404);

    // The operator can still restore it, and the time starts again.
    expect(await service.cleanupStaging(100)).toMatchObject({deleted: [], failed: []});
    await catalog.changeStatus("acme", workspaceStatuses.active, new Date());
    await catalog.changeStatus("acme", workspaceStatuses.removed, new Date());
    await setRemovalAge("acme", 30 * 24 * 60 + 1);
    // A second removal does not move the time.
    await catalog.changeStatus("acme", workspaceStatuses.removed, new Date());
    expect(await service.cleanupStaging(100)).toMatchObject({deleted: ["acme"], failed: []});
    expect(await tablesWith(storage, "postgres", [acme.workspace.installationId]))
      .toEqual([]);
    expect(await countObjects(acme.workspace)).toBe(0);
    expect(await publicStatuses(port, kept)).toEqual([200, 200]);
    expect(await countObjects(beta.workspace)).toBeGreaterThan(0);

    // The account stays, and the name is free.
    expect(await countOf("accounts", "email", mara)).toBe(1);
    expect((await createWorkspace(
      browser, await browser.open(`${accountOrigin}/`), "New Acme", "acme",
    )).url).toBe("https://acme.example.com/review");
  });

  test("WSP-010-F: only an owner deletes a workspace, and a deletion that stops continues later", async () => {
    let storageWorks = false;
    const {catalog, port, service} = await startService({
      objectStorage: {
        create: (installationId) => {
          const provider = objectStorage.create(installationId);
          return {
            ...provider,
            removeAll: () => storageWorks
              ? provider.removeAll()
              : Promise.reject(new Error("The storage is broken.")),
          };
        },
        kind: objectStorage.kind,
      },
      stagingCleanupPolicy: {
        ...defaultStagingCleanupPolicy,
        deletedDataRetentionDays: 0,
        schedule: "external",
      },
    });
    const [first, second] = await openTwo(catalog, port);
    await publish(port, first, "First report", "account_required");
    const nadia = signInAs("nadia");
    await admit(port, first, nadia);
    const member = new WorkspaceBrowser(port);
    const home = await member.open(`${accountOrigin}/auth/login`);
    expect(home.text).toContain("first.example.com");
    expect(home.text).not.toContain("/delete-workspace");
    const address = `${accountOrigin}/delete-workspace?name=first`;
    const fields = {confirmation: "first", csrf: csrfOf(home)};
    expect(await statusOf(member, address)).toBe(404);
    expect((await member.submit(address, fields)).response.status).toBe(404);
    // Another page, also one of a workspace, cannot send the form of an owner.
    Object.assign(oidcProvider.claims, administrator);
    const owner = new WorkspaceBrowser(port);
    const csrf = csrfOf(await owner.open(`${accountOrigin}/auth/login`));
    const refused = [
      await owner.submit(address, {confirmation: "first", csrf}, second.origin),
      await owner.submit(address, {confirmation: "first", csrf: csrfOf(home)}),
    ];
    expect(refused.map(({response}) => response.status)).toEqual([403, 403]);
    expect((await catalog.list()).map(({status}) => status)).toEqual(["active", "active"]);

    // Another process can still serve it for some minutes.
    const form = await owner.open(address);
    expect(form.text).toContain("in a few minutes");
    await confirmDeletion(owner, form, "first");
    expect(await service.cleanupStaging(100)).toMatchObject({deleted: [], failed: []});
    await setRemovalAge("first", 11);
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    expect(await service.cleanupStaging(100)).toMatchObject({deleted: [], failed: ["first"]});
    expect(await countObjects(first.workspace)).toBeGreaterThan(0);
    await expect(catalog.changeStatus("first", workspaceStatuses.active, new Date()))
      .rejects.toMatchObject({reason: "not_found"});
    await expect(catalog.create({name: "first", now: new Date(), ownerEmail}))
      .rejects.toMatchObject({reason: "used"});
    storageWorks = true;
    expect(await service.cleanupStaging(100)).toMatchObject({deleted: ["first"], failed: []});
    expect(await tablesWith(storage, "postgres", [first.workspace.installationId]))
      .toEqual([]);
    expect(await countObjects(first.workspace)).toBe(0);
    expect((await catalog.list()).map(({name}) => name)).toEqual(["second"]);
  });

  test("WSP-011-B: a person deletes the account, and the workspaces keep the shared work without the name", async () => {
    const {catalog, port, service} = await startService({signUp: true});
    const [first, second] = await openTwo(catalog, port);
    const teamPage = await publish(port, first, "Page of the team", "account_required");
    const petra = signInAs("petra");
    const memberId = await admit(port, first, petra, "Petra Lima");
    await storage.execute(
      `UPDATE installation_members SET role = 'administrator' WHERE id = '${memberId}'`,
    );
    await invite(port, second, petra);
    const browser = new WorkspaceBrowser(port);
    await browser.open(`${first.origin}/auth/login`);
    const member = await openSession(port, first.workspace, browser, memberId);
    await invite(port, member, "somebody@example.test");
    const shared = await publish(port, member, "Shared page", "public_link");
    const secret = await publish(port, member, "Private page", "account_required");
    await setAccess(port, member, secret, "restricted");
    await comment(port, member, teamPage, "Text of the comment");
    await sendReport(new WorkspaceBrowser(port), shared.links.artifact, {email: petra});
    const objects = await countObjects(first.workspace);

    const form = await browser.open(`${accountOrigin}/delete-account`);
    expect(form.text).toContain(`Write <strong>${petra}</strong> to confirm`);
    expect((await confirmDeletion(browser, form, "petra")).response.status).toBe(422);
    const deleted = await confirmDeletion(browser, form, petra);
    expect(deleted.response.status).toBe(200);
    expect(deleted.text).toContain("We deleted your account");
    expect(browser.cookies(accountOrigin)).toBe("");

    expect(await tablesWith(storage, "postgres", ["petra", "Petra", secret.artifact.id]))
      .toEqual([]);
    expect(await countOf("installation_members", "id", memberId)).toBe(0);
    expect((await send(port, `${first.origin}/api/v1/session`, {
      headers: {Cookie: member.session.cookies},
    })).status).toBe(401);
    expect((await send(port, `${first.origin}/api/v1/artifacts`, {
      headers: {Authorization: `Bearer ${member.apiKey}`},
    })).status).toBe(401);

    // The team keeps the page and the comment. The public link is closed.
    expect(await artifactNames(port, first.origin, {Cookie: first.session.cookies}))
      .toEqual(["Shared page", "Page of the team"]);
    expect(await publicStatuses(port, shared)).toEqual([404, 401]);
    expect(await commentsOf(port, first, teamPage))
      .toEqual([{author: "Deleted person", body: "Text of the comment"}]);
    expect(await service.cleanupStaging(100)).toMatchObject({failed: []});
    // The pass removes the private page and the staged copies of the others.
    expect(await countObjects(first.workspace)).toBeLessThan(objects);
    expect(await storage.rows("SELECT sha256 FROM blob_removals WHERE state <> 'removed'"))
      .toEqual([]);

    // The same address starts again with nothing.
    signInAs("petra");
    const again = await new WorkspaceBrowser(port).open(`${accountOrigin}/auth/login`);
    expect(again.text).toContain("You do not belong to a workspace yet.");
  });

  test("WSP-012-B: a workspace that uses all its requests or its storage does not change the other one", async () => {
    const {catalog, port} = await startService({
      limits: {
        proxyCount: 1,
        requestLimits: {...defaultRequestLimits, workspace: 60},
        storageQuota: {bytes: page("Report 1").length, files: 10},
      },
    });
    const [first, second] = await openTwo(catalog, port);
    await publish(port, first, "Report 1", "public_link");
    expect(await planStatus(port, first, "Report 2")).toBe(409);
    expect(await planStatus(port, second, "Report 2")).toBe(201);

    const read = ({apiKey, origin}: OpenWorkspace) =>
      send(port, `${origin}/api/v1/artifacts`, {
        headers: {Authorization: `Bearer ${apiKey}`},
      });
    const answers = await Promise.all(Array.from({length: 70}, () => read(first)));
    const refused = answers.filter(({status}) => status === 429);
    expect(refused.length).toBeGreaterThan(5);
    expect(failureSchema.parse(await refused[0]?.json()).error.code)
      .toBe("REQUEST_RATE_LIMITED");
    expect(Number(refused[0]?.headers.get("Retry-After"))).toBeGreaterThan(0);
    // A visitor of the busy workspace waits also, on each of its hosts.
    expect((await send(port, `${first.origin}/review`)).status).toBe(429);
    expect((await read(second)).status).toBe(200);
  });

  test("WSP-012-F: many slow requests of one workspace leave database connections for the other one", async () => {
    const {catalog, port} = await startService({postgresMaxConnections: 4});
    const [first, second] = await openTwo(catalog, port);
    // The rows of the first workspace stay locked for some seconds.
    const locked = storage.execute(`DO $$ BEGIN
      PERFORM 1 FROM projects
      WHERE installation_id = '${first.workspace.installationId}' FOR UPDATE;
      PERFORM pg_sleep(4);
    END $$`);
    await vi.waitFor(async () => {
      expect(await storage.rows(
        "SELECT 1 AS found FROM pg_stat_activity WHERE wait_event = 'PgSleep'",
      )).toHaveLength(1);
    }, {interval: 50, timeout: 3_000});
    let ended = 0;
    const waiting = Array.from({length: 20}, async (_, index) => {
      const status = await planStatus(port, first, `Slow ${index}`);
      ended += 1;
      return status;
    });
    await new Promise((resolve) => setTimeout(resolve, 300));
    await publish(port, second, "Quick", "public_link");
    expect(ended).toBe(0);
    await locked;
    expect(new Set(await Promise.all(waiting))).toEqual(new Set([201]));
  });

  test("a visitor behind the proxy has a limit for sign-ins and wrong keys, and a signed-in person does not wait", async () => {
    const {catalog, port} = await startService({
      limits: {
        proxyCount: 1,
        requestLimits: {...defaultRequestLimits, signIn: 10},
        storageQuota: null,
      },
    });
    const [open] = await openTwo(catalog, port);
    const from = (address: string, path: string, headers = {}) =>
      send(port, `${open.origin}${path}`, {
        // The visitor writes the first entry, and the proxy adds the last one.
        headers: {...headers, "X-Forwarded-For": `203.0.113.${randomInt(250)}, ${address}`},
      });
    const signIns = await inParallel(
      Array.from({length: 12}, () => "198.51.100.7"),
      (address) => from(address, "/auth/login"),
    );
    expect(signIns.filter(({status}) => status === 302)).toHaveLength(10);
    expect(signIns.filter(({status}) => status === 429)).toHaveLength(2);
    expect((await from("198.51.100.8", "/auth/login")).status).toBe(302);
    // The account host counts the same address.
    expect((await send(port, `${accountOrigin}/auth/login`, {
      headers: {"X-Forwarded-For": "198.51.100.7"},
    })).status).toBe(429);

    const withKey = (key: string) =>
      from("198.51.100.9", "/api/v1/artifacts", {Authorization: `Bearer ${key}`});
    const wrongKeys = Array.from({length: 20}, () =>
      `as_key_key_${randomUUID().replaceAll("-", "")}_${"b".repeat(43)}`);
    const statuses = (await Promise.all(wrongKeys.map(withKey))).map(({status}) => status);
    expect(statuses.filter((status) => status === 401)).toHaveLength(10);
    expect(statuses.filter((status) => status === 429)).toHaveLength(10);
    // The server knows this key, so the wrong keys of its network stop nothing.
    expect((await withKey(open.apiKey)).status).toBe(429);
    expect((await from("198.51.100.10", "/api/v1/artifacts", {
      Authorization: `Bearer ${open.apiKey}`,
    })).status).toBe(200);
    expect((await withKey(open.apiKey)).status).toBe(200);
  });

  test("WSP-011-F: the only owner of a workspace cannot delete the account, and two owners cannot leave it together", async () => {
    const {catalog, port} = await startService({signUp: true});
    const quentin = signInAs("quentin");
    const browser = new WorkspaceBrowser(port);
    await createWorkspace(
      browser, await browser.open(`${accountOrigin}/auth/login`), "Acme <Lab>", "acme",
    );
    const acme = await openSession(port, await workspaceNamed(catalog, "acme"), browser);
    await publish(port, acme, "Report", "account_required");
    const before = await tablesWith(storage, "postgres", [quentin, "quentin"]);
    const form = await browser.open(`${accountOrigin}/delete-account`);
    const refused = await confirmDeletion(browser, form, quentin);
    expect(refused.response.status).toBe(409);
    expect(refused.text).toContain("You are the only owner of <strong>Acme &lt;Lab&gt;</strong>");
    expect(await tablesWith(storage, "postgres", [quentin, "quentin"])).toEqual(before);
    expect(await readRole(port, acme.origin, browser)).toBe("owner");
    expect((await browser.submit(
      `${accountOrigin}/delete-account`,
      {confirmation: quentin, csrf: csrfOf(form)},
      acme.origin,
    )).response.status).toBe(403);

    // Of two owners at the same time, one stays.
    const rosa = signInAs("rosa");
    const rosaId = await admit(port, acme, rosa);
    await storage.execute(
      `UPDATE installation_members SET role = 'owner' WHERE id = '${rosaId}'`,
    );
    const other = new WorkspaceBrowser(port);
    await other.open(`${accountOrigin}/auth/login`);
    const outcomes = await Promise.all([
      confirmDeletion(browser, form, quentin),
      confirmDeletion(other, await other.open(`${accountOrigin}/delete-account`), rosa),
    ]);
    expect(outcomes.map(({response}) => response.status).toSorted((left, right) => left - right)).toEqual([200, 409]);
    const [stays] = z.array(z.object({email: z.string()})).parse(await storage.rows(
      `SELECT email FROM installation_members
       WHERE installation_id = '${acme.workspace.installationId}' AND role = 'owner'`,
    ));
    expect((await workspaceNamed(catalog, "acme")).ownerEmail).toBe(stays?.email);

    // After the removal of the workspace, the last owner can go.
    await catalog.changeStatus("acme", workspaceStatuses.removed, new Date());
    const last = stays?.email === rosa ? other : browser;
    const gone = await confirmDeletion(
      last, await last.open(`${accountOrigin}/delete-account`), stays?.email ?? "",
    );
    expect(gone.response.status).toBe(200);
    expect(await tablesWith(storage, "postgres", [quentin, rosa])).toEqual([]);
    expect((await workspaceNamed(catalog, "acme")).ownerEmail)
      .toBe("nobody@deleted.invalid");
  });

  /** Move the removal of a workspace to the past. */
  function setRemovalAge(name: string, minutes: number): Promise<void> {
    const removedAt = new Date(Date.now() - minutes * 60 * 1_000).toISOString();
    return storage.execute(
      `UPDATE workspaces SET updated_at = '${removedAt}' WHERE name = '${name}'`,
    );
  }

  /** Count the stored files of one workspace. */
  async function countObjects({installationId}: Workspace): Promise<number> {
    const client = new S3Client({
      credentials: {accessKeyId: accessKey, secretAccessKey: secretKey},
      endpoint,
      forcePathStyle: true,
      region,
    });
    try {
      const digest = createHash("sha256").update(installationId).digest("hex");
      const listed = await client.send(new ListObjectsV2Command({
        Bucket: bucket,
        Prefix: `installations/${digest}/`,
      }));
      return listed.KeyCount ?? 0;
    } finally {
      client.destroy();
    }
  }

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
    readonly defaultAppearance?: Appearance;
    readonly limits?: ServiceLimits;
    readonly objectStorage?: ObjectStorageProviderFactory;
    readonly postgresMaxConnections?: number;
    readonly signUp?: boolean;
    readonly stagingCleanupPolicy?: StagingCleanupPolicy;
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
    const server = await serveHttp({
      hostname: "127.0.0.1",
      port: 0,
      proxyCount: options.limits?.proxyCount ?? 0,
    }, {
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

  async function countReports() {
    const [row] = await storage.rows(
      "SELECT count(*)::int AS found FROM public_link_reports WHERE dismissed_at IS NULL",
    );
    return row?.["found"];
  }

  /** The commands of the operator, with the same database role as the service. */
  async function openPageControl(): Promise<PublicPageControl> {
    const database = await PostgresDatabase.open({
      applicationName: "workspace-catalog-test",
      maxConnections: 1,
      url: Redacted.make(await limitedDatabaseUrl(storage.databaseUrl)),
    }, "validate");
    closers.push(() => database.close());
    return new PublicPageControl({contentDomain, database, serviceOrigin});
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

async function workspaceNamed(catalog: PostgresWorkspaceCatalog, name: string) {
  const found = (await catalog.list()).find((workspace) => workspace.name === name);
  if (found === undefined) throw new Error(`The catalog has no workspace ${name}.`);
  return found;
}

/** Send the form of a deletion with the text that the person wrote. */
function confirmDeletion(
  browser: WorkspaceBrowser,
  form: OpenedPage,
  confirmation: string,
): Promise<OpenedPage> {
  return browser.submit(form.url, {confirmation, csrf: csrfOf(form)});
}

type Publication = z.infer<typeof publicationSchema>;

async function comment(
  port: number,
  open: OpenWorkspace,
  {artifact, version}: Publication,
  body: string,
): Promise<void> {
  const response = await send(
    port,
    `${open.origin}/api/v1/artifacts/${artifact.id}/versions/${version.id}/comments?projectId=${artifact.projectId}`,
    {
      body: JSON.stringify({body}),
      headers: {...mutationHeaders(open), "Idempotency-Key": randomUUID()},
      method: "POST",
    },
  );
  expect(response.status).toBe(201);
}

async function commentsOf(port: number, open: OpenWorkspace, {artifact}: Publication) {
  const response = await send(
    port,
    `${open.origin}/api/v1/artifacts/${artifact.id}/comments?projectId=${artifact.projectId}`,
    {headers: {Cookie: open.session.cookies}},
  );
  return z.object({items: z.array(z.object({
    author: z.object({displayName: z.string()}).loose(),
    body: z.string(),
  }).loose())}).loose().parse(await response.json()).items
    .map(({author, body}) => ({author: author.displayName, body}));
}

async function setAccess(
  port: number,
  open: OpenWorkspace,
  {artifact, version}: Publication,
  accessSetting: string,
): Promise<void> {
  const response = await send(
    port,
    `${open.origin}/api/v1/artifacts/${artifact.id}/access?projectId=${artifact.projectId}`,
    {
      body: JSON.stringify({accessSetting, expectedCurrentVersionId: version.id}),
      headers: {...mutationHeaders(open), "Idempotency-Key": randomUUID()},
      method: "PATCH",
    },
  );
  expect(response.status).toBe(200);
}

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
async function admit(
  port: number,
  open: OpenWorkspace,
  email: string,
  displayName = "Ana",
): Promise<string> {
  const response = await send(port, `${open.origin}/api/v1/members`, {
    body: JSON.stringify({displayName, email, role: "member"}),
    headers: mutationHeaders(open),
    method: "POST",
  });
  expect(response.status).toBe(201);
  return z.object({member: z.object({id: z.string()}).loose()}).loose()
    .parse(await response.json()).member.id;
}

type InvitingSession = Pick<OpenWorkspace, "origin" | "session">;

function sendInvitation(
  port: number,
  from: InvitingSession,
  body: {readonly email: string; readonly role?: string},
): Promise<Response> {
  return send(port, `${from.origin}/api/v1/invitations`, {
    body: JSON.stringify(body),
    headers: mutationHeaders(from),
    method: "POST",
  });
}

async function inviteStatus(
  port: number,
  from: InvitingSession,
  body: {readonly email: string; readonly role?: string},
): Promise<number> {
  return (await sendInvitation(port, from, body)).status;
}

async function invite(
  port: number,
  from: InvitingSession,
  email: string,
  role = "member",
): Promise<IssuedInvitation> {
  const response = await sendInvitation(port, from, {email, role});
  expect(response.status).toBe(201);
  return issuedInvitationSchema.parse(await response.json());
}

/** Read the addresses with an invitation that waits, as an admin sees them. */
async function waitingEmails(port: number, open: InvitingSession) {
  const response = await send(port, `${open.origin}/api/v1/invitations`, {
    headers: {Cookie: open.session.cookies},
  });
  return z.object({invitations: z.array(invitationSchema)}).strict()
    .parse(await response.json()).invitations.map(({email}) => email);
}

async function cancelInvitation(
  port: number,
  open: InvitingSession,
  id: string,
): Promise<number> {
  return (await send(port, `${open.origin}/api/v1/invitations/${id}/cancel`, {
    headers: mutationHeaders(open),
    method: "POST",
  })).status;
}

/** Send the form of a report as a visitor without an account. */
function sendReport(
  visitor: WorkspaceBrowser,
  address: string,
  fields: Readonly<Record<string, string>> = {},
  origin = accountOrigin,
): Promise<OpenedPage> {
  return visitor.submit(`${accountOrigin}/report`, {
    details: "It asks for a password.",
    email: "",
    page: address,
    reason: "deception",
    ...fields,
  }, origin);
}

/** Read the reports that an admin sees. The strict schema refuses the email. */
async function readReports(port: number, open: InvitingSession) {
  const response = await send(port, `${open.origin}/api/v1/public-link-reports`, {
    headers: {Cookie: open.session.cookies},
  });
  return z.object({reports: z.array(reportSchema)}).strict()
    .parse(await response.json()).reports;
}

async function dismissReport(
  port: number,
  open: InvitingSession,
  id: string,
): Promise<number> {
  return (await send(port, `${open.origin}/api/v1/public-link-reports/${id}/dismiss`, {
    headers: mutationHeaders(open),
    method: "POST",
  })).status;
}

/** Read a page without an account: for the viewer, and at the content host. */
async function publicStatuses(
  port: number,
  {artifact, links}: z.infer<typeof publicationSchema>,
): Promise<readonly number[]> {
  const {origin} = new URL(links.artifact);
  const answers = await Promise.all([
    send(port, `${origin}/api/v1/public/artifacts/${artifact.id}`),
    send(port, links.version),
  ]);
  return answers.map(({status}) => status);
}

/** Close and block the public link of one page as an admin. */
async function closePublicLink(
  port: number,
  open: InvitingSession,
  {artifact, version}: z.infer<typeof publicationSchema>,
): Promise<number> {
  return (await send(
    port,
    `${open.origin}/api/v1/administration/public-links/make-private`,
    {
      body: JSON.stringify({
        block: true,
        items: [{
          artifactId: artifact.id,
          expectedCurrentVersionId: version.id,
          idempotencyKey: randomUUID(),
          projectId: artifact.projectId,
        }],
      }),
      headers: mutationHeaders(open),
      method: "POST",
    },
  )).status;
}

/** What an answer says that is not the address or the time. */
function withoutIdentity({invitation}: IssuedInvitation) {
  return {...invitation, createdAt: "", email: "", expiresAt: "", id: ""};
}

async function statusOf(browser: WorkspaceBrowser, url: string): Promise<number> {
  return (await browser.open(url)).response.status;
}

/** Click the button of the page of an invitation. */
function acceptInvitation(
  browser: WorkspaceBrowser,
  offer: OpenedPage,
): Promise<OpenedPage> {
  return browser.submit(`${accountOrigin}/invitation`, {csrf: csrfOf(offer)});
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
  /** The key acts as this member. Without it, the key belongs to a service. */
  memberId?: string,
): Promise<OpenWorkspace> {
  const origin = workspaceOrigin(serviceOrigin, workspace.name);
  const session = readSession(browser.cookies(origin));
  const issued = await send(port, `${origin}/api/v1/api-keys`, {
    body: JSON.stringify({
      capabilities: ["artifact:create", "artifact:read"],
      expiresAt: "2099-01-01T00:00:00.000Z",
      memberId,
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

/** Plan an upload that stores nothing yet, and read only its status. */
async function planStatus(
  port: number,
  {apiKey, origin}: OpenWorkspace,
  title: string,
): Promise<number> {
  const {status} = await send(port, `${origin}/api/v1/uploads`, {
    body: JSON.stringify(uploadPlan(title)),
    headers: {Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json"},
    method: "POST",
  });
  return status;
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
