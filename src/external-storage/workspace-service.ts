import {Cause, Effect, Fiber, ManagedRuntime, type Redacted, Schedule} from
  "effect";

import type {InteractiveIdentityProvider} from
  "../application/interactive-login.js";
import {accountHostName} from "../core/account.js";
import {type Appearance, originalAppearance} from "../core/appearance.js";
import type {BrowserAccess} from "../core/browser-access.js";
import {deletedBefore} from "../core/deleted-data.js";
import {type ErrorCode, errorCodes} from "../core/errors.js";
import type {ServiceLimits} from "../core/service-limits.js";
import {
  readWorkspaceHost,
  type Workspace,
  workspaceOrigin,
  workspaceStatuses,
} from "../core/workspace.js";
import {type ClientAddress, createRequestGate} from "../http/request-gate.js";
import {createAccountApp, invitationPath, reportPath} from
  "../http/create-account-app.js";
import {createAccountIdentityProvider} from
  "../identity/account-identity-provider.js";
import type {RuntimeLifecycle, RuntimeLifecycleState} from
  "../lifecycle/runtime-readiness.js";
import {
  defaultStagingCleanupPolicy,
  type StagingCleanupPolicy,
} from "../lifecycle/staging-cleanup.js";
import {structuredLoggingLayer} from "../observability/application-observability.js";
import {PostgresAccountRepository} from "../storage/postgres-account-repository.js";
import {
  PostgresDatabase,
  type PostgresAuthentication,
} from "../storage/postgres-database.js";
import {PostgresInvitationRepository} from
  "../storage/postgres-invitation-repository.js";
import {PostgresPersonDeletion} from "../storage/postgres-person-deletion.js";
import {PostgresPublicLinkReportRepository} from
  "../storage/postgres-public-link-report-repository.js";
import {PostgresWorkspaceCatalog} from "../storage/postgres-workspace-catalog.js";
import {AccountService} from "./account-service.js";
import {submitReport, WorkspaceReports} from "./public-link-reports.js";
import {WorkspaceDeletion, workspacesRemovedBefore} from "./workspace-deletion.js";
import {WorkspaceInvitations} from "./workspace-invitations.js";
import {
  createInstallationRuntime,
  type ExternalStorageRuntime,
  externalStorageReadiness,
  type InstallationRuntimeConfig,
} from "./create-external-storage-runtime.js";

/**
 * Login and MCP settings that belong to one origin. The service uses the login
 * provider at the origin of the accounts and the MCP settings of each workspace.
 */
export type WorkspaceAuthentication = Pick<
  InstallationRuntimeConfig,
  | "externalMcpOAuthVerifier"
  | "interactiveIdentityProvider"
  | "mcpOAuthResource"
>;

/** Configuration of one process that serves many workspaces. */
export interface WorkspaceServiceConfig extends Required<Pick<
  InstallationRuntimeConfig,
  | "completedRequestLogSampleRate"
  | "contentDomain"
  | "documentLimits"
  | "objectStorage"
  | "serviceVersion"
  | "sessionLifetimeMilliseconds"
>> {
  readonly browserAccess: Extract<BrowserAccess, {readonly mode: "private_team"}>;
  /** How long a process can use an old answer of the catalog. */
  readonly catalogCacheMilliseconds?: number;
  readonly createAuthentication: (address: {
    readonly applicationOrigin: string;
  }) => Promise<WorkspaceAuthentication>;
  readonly databaseAuthentication?: PostgresAuthentication;
  /** The look of the accounts, and of each workspace that chose none. */
  readonly defaultAppearance?: Appearance;
  readonly databaseUrl: Redacted.Redacted;
  /** Limits of each workspace and of the requests; absent is no limit. */
  readonly limits?: ServiceLimits;
  /** The parent origin. The workspace `acme` is at `acme.` below its host. */
  readonly origin: string;
  /** The maximum for all workspaces of this process together. */
  readonly postgresMaxConnections?: number;
  readonly runtimeLifecycle: RuntimeLifecycle;
  /** If each person with a verified address can create a workspace. */
  readonly signUp: boolean;
  readonly stagingCleanupPolicy?: StagingCleanupPolicy;
  /** How long the start or one cleanup of a workspace can take. */
  readonly workspaceDeadlineMilliseconds?: number;
}

/** What one pass of the background work did in the workspaces with work. */
export interface WorkspaceCleanupReport {
  readonly completed: number;
  /** The removed workspaces whose data the pass deleted. */
  readonly deleted: readonly string[];
  readonly failed: readonly string[];
}

/** One process that serves each workspace of the catalog at its own host. */
export interface WorkspaceService {
  /**
   * Remove the expired uploads and the deleted artifacts of each workspace,
   * and delete the workspaces that somebody removed long ago.
   */
  cleanupStaging(limit: number): Promise<WorkspaceCleanupReport>;
  close(): Promise<void>;
  readonly fetch: (request: Request, address?: ClientAddress) => Promise<Response>;
}

const maximumCatalogAnswers = 10_000;
const simultaneousWorkspaceCleanups = 4;

/** Connect to the shared providers and serve the workspaces of the catalog. */
export async function createWorkspaceService(
  config: WorkspaceServiceConfig,
): Promise<WorkspaceService> {
  const cleanupPolicy = config.stagingCleanupPolicy ?? defaultStagingCleanupPolicy;
  const deadline = config.workspaceDeadlineMilliseconds ?? 30_000;
  const domains = {
    content: config.contentDomain,
    workspaces: new URL(config.origin).hostname,
  };
  const database = await PostgresDatabase.open({
    applicationName: "artifact-server:workspaces",
    authentication: config.databaseAuthentication,
    maxConnections: config.postgresMaxConnections ?? 10,
    url: config.databaseUrl,
  }, "validate");
  try {
    await database.requireRowSecurity();
  } catch (cause) {
    await database.close();
    throw cause;
  }
  const probeStorage = config.objectStorage.create("workspace-service-readiness");
  const observability = ManagedRuntime.make(structuredLoggingLayer);
  const catalog = new PostgresWorkspaceCatalog(database);
  const answers = new CatalogAnswers(config.catalogCacheMilliseconds ?? 10_000);
  const runtimes = new Map<string, Promise<ExternalStorageRuntime>>();
  const gate = createRequestGate(config.limits?.requestLimits ?? null);
  let closed = false;

  const accountOrigin = workspaceOrigin(config.origin, accountHostName);
  let loginProvider: Promise<InteractiveIdentityProvider> | null = null;
  const startLoginProvider = async (): Promise<InteractiveIdentityProvider> => {
    const {interactiveIdentityProvider} = await config.createAuthentication({
      applicationOrigin: accountOrigin,
    });
    if (interactiveIdentityProvider === undefined || interactiveIdentityProvider === null) {
      throw new Error("The workspace service has no login provider.");
    }
    return interactiveIdentityProvider;
  };
  const clock = {now: () => new Date()};
  const invitations = new PostgresInvitationRepository(database);
  const reports = new PostgresPublicLinkReportRepository(database);
  const deletion = new WorkspaceDeletion({database, objectStorage: config.objectStorage});
  const accounts = new AccountService({
    accounts: new PostgresAccountRepository(database),
    credentialAccepted: gate?.accept,
    catalog,
    clock,
    invitations,
    // A provider that did not start runs again at the next login.
    loginProvider: () => {
      loginProvider ??= beforeDeadline(
        startLoginProvider(),
        deadline,
        "The start of the login provider",
      ).catch((cause: unknown) => {
        loginProvider = null;
        throw cause;
      });
      return loginProvider;
    },
    people: new PostgresPersonDeletion(database),
    sessionLifetimeMilliseconds: config.sessionLifetimeMilliseconds,
    credentialsEnded: async (sessions) => {
      await Promise.allSettled(sessions.map(async ({installationId, tokenDigest}) =>
        (await runtimes.get(installationId))?.forgetCredential(tokenDigest)
      ));
    },
  });
  const defaultAppearance = config.defaultAppearance ?? originalAppearance;
  const accountApp = createAccountApp({
    accounts,
    appearance: defaultAppearance,
    deletedDataRetentionDays: cleanupPolicy.deletedDataRetentionDays,
    reportFailure: (cause) => {
      observability.runFork(
        Effect.logError("A request to the accounts failed.").pipe(
          Effect.annotateLogs({failure: failureText(cause)}),
        ),
      );
    },
    serviceOrigin: config.origin,
    submitReport: (form) =>
      submitReport({catalog, domains, reports}, clock.now(), form),
    signUp: config.signUp,
    unknownPath: unknownAddress,
    workspaceChanged: (name) => answers.forget(`name:${name}`),
  });

  const startRuntime = async (
    workspace: Workspace,
  ): Promise<ExternalStorageRuntime> => {
    const applicationOrigin = workspaceOrigin(config.origin, workspace.name);
    const authentication = await config.createAuthentication({applicationOrigin});
    return createInstallationRuntime({
      ...authentication,
      interactiveIdentityProvider: createAccountIdentityProvider({
        accountOrigin,
        redeem: (code, codeChallenge) =>
          accounts.redeem(workspace.installationId, code, codeChallenge),
        workspaceName: workspace.name,
      }),
      apiToken: null,
      applicationOrigin,
      bootstrapAdministratorEmail: workspace.ownerEmail,
      browserAccess: config.browserAccess,
      completedRequestLogSampleRate: config.completedRequestLogSampleRate,
      contentDomain: config.contentDomain,
      defaultAppearance,
      documentLimits: config.documentLimits,
      credentialAccepted: gate === null ? undefined : (credential, personId) =>
        gate.accept(credential, `${workspace.installationId}:${personId}`),
      storageQuota: config.limits?.storageQuota ?? null,
      installationId: workspace.installationId,
      logAnnotations: {workspace: workspace.name},
      objectStorage: config.objectStorage,
      runtimeLifecycle: config.runtimeLifecycle,
      serviceVersion: config.serviceVersion,
      sessionLifetimeMilliseconds: config.sessionLifetimeMilliseconds,
      // One loop of the service does this work for each workspace.
      stagingCleanupPolicy: {...cleanupPolicy, schedule: "external"},
      workspaceAccess: {
        invitations: new WorkspaceInvitations({
          clock,
          installationId: workspace.installationId,
          invitations,
          invitationUrl: (secret) => `${accountOrigin}${invitationPath}?token=${secret}`,
        }),
        reports: new WorkspaceReports(reports, workspace.installationId, clock),
        reportUrl: (artifactId) =>
          `${accountOrigin}${reportPath}?${new URLSearchParams({
            page: `${applicationOrigin}/artifacts/${artifactId}`,
          }).toString()}`,
        list: async (sessionToken) => {
          const account = await accounts.accountInWorkspace(
            workspace.installationId,
            sessionToken,
          );
          const memberships = account === null ? [] : await accounts.memberships(account);
          return {
            accountUrl: `${accountOrigin}/`,
            workspaces: memberships.map(({installationId, name, title}) => ({
              current: installationId === workspace.installationId,
              enterUrl: `${workspaceOrigin(config.origin, name)}/auth/login?returnTo=/review`,
              name,
              title,
            })),
          };
        },
        signOut: (sessionToken) =>
          accounts.signOutInWorkspace(workspace.installationId, sessionToken),
      },
    }, {close: () => Promise.resolve(), database});
  };

  /** Get the runtime of a workspace. A failed start runs again at the next use. */
  const runtimeOf = (workspace: Workspace): Promise<ExternalStorageRuntime> => {
    if (closed) return Promise.reject(new Error("The service is closed."));
    const {installationId} = workspace;
    const current = runtimes.get(installationId);
    if (current !== undefined) return current;
    const start = startRuntime(workspace);
    const started = beforeDeadline(start, deadline, "The start of the workspace");
    runtimes.set(installationId, started);
    started.catch((cause: unknown) => {
      if (runtimes.get(installationId) === started) runtimes.delete(installationId);
      // A start that ends after its deadline has no user, so close it.
      start.then((late) => late.close(), () => undefined).catch(() => undefined);
      report("The start of a workspace failed.", workspace, cause);
    });
    return started;
  };

  const report = (message: string, workspace: Workspace, cause: unknown): void => {
    observability.runFork(Effect.logError(message).pipe(Effect.annotateLogs({
      failure: failureText(cause),
      installation_id: workspace.installationId,
      workspace: workspace.name,
    })));
  };

  const cleanWorkspace = async (workspace: Workspace, limit: number) => {
    try {
      const runtime = await runtimeOf(workspace);
      const {deletedData, failed} = await beforeDeadline(
        runtime.cleanupStaging(limit),
        deadline,
        "The cleanup of the workspace",
      );
      if (failed + deletedData.failed > 0) {
        throw new Error(
          `${failed} expired uploads and ${deletedData.failed} deleted items remain.`,
        );
      }
      return null;
    } catch (cause) {
      report("The cleanup of a workspace failed.", workspace, cause);
      return workspace.name;
    }
  };

  const closeRemovedWorkspaces = async (active: ReadonlySet<string>) => {
    const removed = [...runtimes].filter(([id]) => !active.has(id));
    for (const [id] of removed) runtimes.delete(id);
    await Promise.allSettled(removed.map(async ([, runtime]) =>
      (await runtime).close()
    ));
  };

  /** Delete one workspace after the other, because each one can be large. */
  const deleteRemovedWorkspaces = async (now: Date, lastDeletion: string | null) => {
    const deleted: string[] = [];
    const failed: string[] = [];
    const removedBefore = lastDeletion === null
      ? null
      : workspacesRemovedBefore(now, lastDeletion);
    for (const workspace of await catalog.listToDelete(removedBefore)) {
      try {
        // eslint-disable-next-line no-await-in-loop
        if (await deletion.delete(workspace, removedBefore ?? "")) deleted.push(workspace.name);
      } catch (cause) {
        report("The deletion of a workspace failed.", workspace, cause);
        failed.push(workspace.name);
      }
    }
    return {deleted, failed};
  };

  const cleanupStaging = async (limit: number): Promise<WorkspaceCleanupReport> => {
    const known = await catalog.list();
    await closeRemovedWorkspaces(new Set(
      known.filter(({status}) => status === workspaceStatuses.active)
        .map(({installationId}) => installationId),
    ));
    const now = new Date();
    const lastDeletion = deletedBefore(now, cleanupPolicy.deletedDataRetentionDays);
    // A workspace without such data does not start for this work.
    const waiting = await catalog.listWithCleanup({
      artifacts: lastDeletion,
      uploads: now.toISOString(),
    });
    const failures = await Effect.runPromise(Effect.forEach(
      waiting,
      (workspace) => Effect.promise(() => cleanWorkspace(workspace, limit)),
      {concurrency: simultaneousWorkspaceCleanups},
    ));
    const failed = failures.filter((name) => name !== null);
    const removals = await deleteRemovedWorkspaces(now, lastDeletion);
    return {
      completed: waiting.length - failed.length,
      deleted: removals.deleted,
      failed: [...failed, ...removals.failed],
    };
  };

  const cleanupLoop = cleanupPolicy.schedule === "background"
    ? observability.runFork(Effect.repeat(
      Effect.tryPromise(() => cleanupStaging(cleanupPolicy.batchSize)).pipe(
        Effect.catchCause((cause) =>
          Effect.logError("The background work of the workspaces failed.").pipe(
            Effect.annotateLogs({failure: Cause.pretty(cause)}),
          )),
      ),
      Schedule.spaced(cleanupPolicy.intervalMilliseconds),
    ))
    : null;

  const serviceResponse = async (request: Request): Promise<Response> => {
    const {pathname} = new URL(request.url);
    if (request.method !== "GET" && request.method !== "HEAD") return unknownAddress();
    if (pathname === "/health") return fixedAnswer(200, {status: "ok"});
    if (pathname !== "/ready") return unknownAddress();
    const lifecycle = config.runtimeLifecycle.current();
    if (lifecycle !== "ready") {
      return fixedAnswer(503, {lifecycle, status: "not_ready"});
    }
    const readiness = await externalStorageReadiness(database, probeStorage);
    return fixedAnswer(
      readiness.status === "ready" ? 200 : 503,
      {...readiness, lifecycle},
    );
  };

  const respond = async (request: Request): Promise<Response> => {
    const host = readWorkspaceHost(new URL(request.url).hostname, domains);
    if (host.kind === "service") return serviceResponse(request);
    if (host.kind === "unknown") return unknownAddress();
    if (host.kind === "account") return accountApp.fetch(request);
    let runtime: ExternalStorageRuntime;
    try {
      const workspace = await (host.kind === "content"
        ? answers.read(`content:${host.token}`, () =>
          catalog.findByContentToken(host.token))
        : answers.read(`name:${host.name}`, () => catalog.findByName(host.name)));
      if (workspace === null) return unknownAddress();
      const refused = gate?.enterWorkspace(request, workspace.installationId) ?? null;
      if (refused !== null) return refused;
      runtime = await runtimeOf(workspace);
    } catch {
      return unavailable();
    }
    return runtime.app.fetch(request);
  };

  return {
    cleanupStaging,
    close: async () => {
      closed = true;
      if (cleanupLoop !== null) {
        await observability.runPromise(Fiber.interrupt(cleanupLoop));
      }
      await closeRemovedWorkspaces(new Set());
      await observability.dispose();
      await Promise.all([probeStorage.close(), database.close()]);
    },
    fetch: (request, address = null) =>
      gate === null
        ? respond(request)
        : gate.answer(request, address, () => respond(request)),
  };
}

/** Answers of the catalog for a short time, so each request does not read it. */
class CatalogAnswers {
  readonly #answers = new Map<string, {
    readonly answer: Promise<Workspace | null>;
    readonly expiresAt: number;
  }>();
  readonly #lifetime: number;

  constructor(lifetimeMilliseconds: number) {
    this.#lifetime = lifetimeMilliseconds;
  }

  /** Read the catalog again at the next use of this key. */
  forget(key: string): void {
    this.#answers.delete(key);
  }

  read(
    key: string,
    load: () => Promise<Workspace | null>,
  ): Promise<Workspace | null> {
    const now = performance.now();
    const known = this.#answers.get(key);
    if (known !== undefined && known.expiresAt > now) return known.answer;
    const answer = load();
    this.#answers.delete(key);
    this.#answers.set(key, {answer, expiresAt: now + this.#lifetime});
    answer.catch(() => {
      if (this.#answers.get(key)?.answer === answer) this.#answers.delete(key);
    });
    // The oldest answer leaves first, so invented hosts cannot fill the memory.
    if (this.#answers.size > maximumCatalogAnswers) {
      const [oldest] = this.#answers.keys();
      if (oldest !== undefined) this.#answers.delete(oldest);
    }
    return answer;
  }
}

function failureText(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause);
}

async function beforeDeadline<Value>(
  work: Promise<Value>,
  milliseconds: number,
  subject: string,
): Promise<Value> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      work,
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(
          () => reject(new Error(`${subject} took more than ${milliseconds} ms.`)),
          milliseconds,
        );
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

/** The one answer for a host that nobody uses, also after a removal. */
function unknownAddress(): Response {
  return fixedAnswer(404, {
    error: {
      code: errorCodes.workspaceNotFound,
      message: "This address does not exist.",
    },
  });
}

function unavailable(): Response {
  return fixedAnswer(503, {
    error: {
      code: errorCodes.workspaceUnavailable,
      message: "This workspace is not available now. Try again in a moment.",
    },
  }, {"Retry-After": "5"});
}

type FixedAnswerBody =
  | {readonly error: {readonly code: ErrorCode; readonly message: string}}
  | {readonly lifecycle?: RuntimeLifecycleState; readonly status: string};

function fixedAnswer(
  status: number,
  body: FixedAnswerBody,
  headers: Readonly<Record<string, string>> = {},
): Response {
  return Response.json(body, {
    headers: {
      ...headers,
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
    status,
  });
}
