import type {CredentialAccepted} from "../application/authentication.js";
import type {StorageQuota} from "../core/service-limits.js";
import {Effect, Layer, ManagedRuntime, type Redacted, References} from "effect";

import type {ApplicationRuntime} from "../application/application-runtime.js";
import type {
  BearerCredentialVerifier,
  ExternalMcpBearerVerifier,
} from "../application/authentication.js";
import {InstallationAccessService} from "../application/installation-access.js";
import type {InteractiveIdentityProvider} from "../application/interactive-login.js";
import type {WorkspaceAccess} from "../application/workspace-access.js";
import {type Appearance, builtInAppearance} from "../core/appearance.js";
import type {Clock} from "../core/ports.js";
import {defaultDocumentLimits, type DocumentLimits} from
  "../core/artifact-data.js";
import type {BrowserAccess} from "../core/browser-access.js";
import type {GroupRolePolicy} from "../core/group-role-policy.js";
import type {
  DirectorySyncReport,
  MemberDirectory,
} from "../application/directory-sync.js";
import {runDirectorySyncPass} from "../lifecycle/directory-sync.js";
import type {ExternalIdentityAdmissionPolicy} from "../core/installation-identity.js";
import {SystemClock, SystemIdGenerator} from "../core/system.js";
import {createHttpApp} from "../http/create-http-app.js";
import type {
  ApiOAuthResourceConfiguration,
  HttpAppDependencies,
  McpOAuthResourceConfiguration,
} from "../http/create-http-app.js";
import {
  defaultCompletedRequestLogSampleRate,
  otlpLayer,
  structuredLoggingLayer,
} from "../observability/application-observability.js";
import {processMetricsLayer} from "../observability/process-metrics.js";
import {createApplicationLayer} from "../local/create-local-application-layer.js";
import {PostgresArtifactLibraryRepository} from
  "../storage/postgres-artifact-library-repository.js";
import {PostgresPagePresenceRepository} from
  "../storage/postgres-page-presence-repository.js";
import {PostgresUploadedFileRepository} from
  "../storage/postgres-uploaded-file-repository.js";
import {PostgresArtifactDataRepository} from
  "../storage/postgres-artifact-data-repository.js";
import {PostgresArtifactRepository} from "../storage/postgres-artifact-repository.js";
import {
  PostgresDatabase,
  type PostgresAuthentication,
} from "../storage/postgres-database.js";
import {PostgresIdentityRepository} from "../storage/postgres-identity-repository.js";
import type {
  ObjectStorageProvider,
  ObjectStorageProviderFactory,
} from "../storage/object-storage-provider.js";
import type {RuntimeLifecycle} from "../lifecycle/runtime-readiness.js";
import {
  defaultStagingCleanupPolicy,
  type CleanupReport,
  runStagingCleanupPass,
  startStagingCleanupSchedule,
  type StagingCleanupPolicy,
} from "../lifecycle/staging-cleanup.js";
import {createNodeWebAssetStore} from "../http/node-web-assets.js";
import {ensureBootstrapManagedApiKey} from
  "../application/bootstrap-managed-api-key.js";
import {
  configuredNodeGitHistory,
  offNodeGitHistoryConfiguration,
  type NodeGitHistoryConfiguration,
} from "../git-history/node-git-history-configuration.js";
import {fixedGitHistoryCapabilityReader} from
  "../git-history/git-history-capability.js";
import type {GitHistoryProviderHealthProbe} from
  "../git-history/git-history-provider-health.js";
import {CloudflareArtifactsRestHealthProbe} from
  "../git-history/cloudflare-artifacts-rest-health-probe.js";
import {
  startGitHistoryCapabilityMonitor,
  type GitHistoryCapabilityMonitor,
} from "../git-history/git-history-capability-monitor.js";
import {PostgresGitHistoryProviderIdentityStore} from
  "../storage/postgres-git-history-provider-identity-store.js";
import {
  type GitHistoryProvider,
  startGitHistoryMirrorWorker,
} from "../git-history/git-history-mirror.js";
import {CloudflareArtifactsGitHistoryProvider} from
  "../git-history/cloudflare-artifacts-git-history-provider.js";

/** Configuration for one stateless Artifact Server process. */
export interface ExternalStorageRuntimeConfig
  extends InstallationRuntimeConfig {
  readonly apiToken: Redacted.Redacted;
  /** Defaults to password authentication through the database URL. */
  readonly databaseAuthentication?: PostgresAuthentication;
  readonly databaseUrl: Redacted.Redacted;
  readonly postgresMaxConnections?: number;
}

/** Configuration for one installation on a database that is already open. */
export interface InstallationRuntimeConfig {
  /** The first managed key. A workspace of the workspace service has none. */
  readonly apiToken: Redacted.Redacted | null;
  readonly apiOAuthResource?: ApiOAuthResourceConfiguration;
  readonly applicationOrigin?: string;
  readonly bootstrapAdministratorEmail: string;
  readonly externalIdentityAdmissionPolicy?: ExternalIdentityAdmissionPolicy;
  readonly browserAccess: Extract<BrowserAccess, {readonly mode: "private_team"}>;
  readonly clock?: Clock;
  readonly completedRequestLogSampleRate?: number;
  readonly contentDomain: string;
  /** The look of the screens where nobody chose one; absent keeps the original look. */
  readonly defaultAppearance?: Appearance;
  /** Learns the person of each accepted credential, for the request limits. */
  readonly credentialAccepted?: CredentialAccepted | undefined;
  /** What the stored files can use; absent is no quota. */
  readonly storageQuota?: StorageQuota | null;
  /** Limits for the documents of each artifact; absent keeps the defaults. */
  readonly documentLimits?: DocumentLimits;
  readonly externalApiBearerVerifier?: BearerCredentialVerifier;
  readonly externalMcpBearerVerifier?: BearerCredentialVerifier;
  readonly externalMcpOAuthVerifier?: ExternalMcpBearerVerifier;
  readonly gitHistory?: NodeGitHistoryConfiguration;
  /** Optional provider seam for real-boundary tests; production composes REST. */
  readonly gitHistoryHealthProbe?: GitHistoryProviderHealthProbe;
  /** Complete provider seam for conformance tests; production composes REST and Git. */
  readonly gitHistoryProvider?: GitHistoryProvider;
  /** Issuer groups that admit people and set their role, when configured. */
  readonly groupRolePolicy?: GroupRolePolicy | null;
  readonly installationId: string;
  readonly interactiveIdentityProvider?: InteractiveIdentityProvider;
  readonly localBootstrapCredential?: Redacted.Redacted;
  /** Fields that each log line of this runtime has. */
  readonly logAnnotations?: Readonly<Record<string, string>>;
  readonly mcpOAuthResource?: McpOAuthResourceConfiguration;
  readonly objectStorage: ObjectStorageProviderFactory;
  readonly runtimeLifecycle?: RuntimeLifecycle;
  readonly serviceVersion?: string;
  readonly sessionLifetimeMilliseconds?: number;
  readonly stagingCleanupPolicy?: StagingCleanupPolicy;
  /**
   * The logs, metrics, and traces of a process that has more than one runtime.
   * Absent starts an exporter for this runtime. Each exporter sends all metrics
   * of the process, so two exporters in one process count each request twice.
   */
  readonly telemetry?: Layer.Layer<never>;
  /** The accounts of the workspace service, when this is one workspace of it. */
  readonly workspaceAccess?: WorkspaceAccess;
}

/** One ready external-storage runtime and its protocol adapter. */
export interface ExternalStorageRuntime {
  readonly app: ReturnType<typeof createHttpApp>;
  cleanupStaging(limit: number): Promise<CleanupReport>;
  close(): Promise<void>;
  /** Stop to accept a session or a key that ended outside this runtime. */
  forgetCredential(tokenDigest: string): Promise<void>;
  /** Make the members match one directory under the given group roles. */
  syncDirectory(
    directory: MemberDirectory,
    policy: GroupRolePolicy,
  ): Promise<DirectorySyncReport>;
}

/** Connect external providers, validate migrations, verify readiness, and build the app. */
export async function createExternalStorageRuntime(
  config: ExternalStorageRuntimeConfig,
): Promise<ExternalStorageRuntime> {
  const database = await PostgresDatabase.open({
    applicationName: `artifact-server:${config.installationId}`,
    authentication: config.databaseAuthentication,
    maxConnections: config.postgresMaxConnections ?? 10,
    url: config.databaseUrl,
  }, "validate");
  return createInstallationRuntime(config, {
    close: () => database.close(),
    database,
  });
}

/**
 * Build one installation on an open database. `close` runs when the runtime
 * closes and when its start fails; the workspace service keeps the database
 * open for the other workspaces.
 */
export async function createInstallationRuntime(
  config: InstallationRuntimeConfig,
  {close: closeDatabase, database: pool}: {
    readonly close: () => Promise<void>;
    readonly database: PostgresDatabase;
  },
): Promise<ExternalStorageRuntime> {
  const runtimeClock = config.clock ?? new SystemClock();
  const stagingCleanupPolicy = config.stagingCleanupPolicy ??
    defaultStagingCleanupPolicy;
  const gitHistory = config.gitHistory ?? offNodeGitHistoryConfiguration();
  let applicationGitHistory = fixedGitHistoryCapabilityReader(
    gitHistory.capability,
  );
  let objectStorage: ObjectStorageProvider | null = null;
  let applicationRuntime: ApplicationRuntime | null = null;
  let gitHistoryMonitor: GitHistoryCapabilityMonitor | null = null;
  let gitHistoryWorker: Awaited<ReturnType<typeof startGitHistoryMirrorWorker>> | null = null;
  try {
    const connectedObjectStorage = config.objectStorage.create(
      config.installationId,
    );
    objectStorage = connectedObjectStorage;
    const database = await pool.forInstallation(config.installationId);
    await Promise.all([
      database.health(),
      connectedObjectStorage.readiness(AbortSignal.timeout(3_000)),
    ]);
    const repository = await PostgresArtifactRepository.open(
      database,
      config.installationId,
    );
    const identityRepository = new PostgresIdentityRepository(
      database,
      config.installationId,
    );
    const configuredGitHistory = configuredNodeGitHistory(gitHistory);
    const gitHistoryProvider = configuredGitHistory === null
      ? null
      : config.gitHistoryProvider ?? new CloudflareArtifactsGitHistoryProvider({
        apiToken: configuredGitHistory.apiToken,
        identity: configuredGitHistory.identity,
      });
    const gitHistoryIdentityStore = configuredGitHistory === null
      ? null
      : new PostgresGitHistoryProviderIdentityStore(
        database,
        config.installationId,
      );
    if (config.apiToken !== null) {
      await ensureBootstrapManagedApiKey({
        credential: config.apiToken,
        installationId: config.installationId,
        now: runtimeClock.now(),
        repository: identityRepository,
      });
    }
    const {blobs, staging} = connectedObjectStorage;
    const applicationAdapters: Parameters<typeof createApplicationLayer>[0] = {
      apiToken: null,
      blobs,
      bootstrapAdministratorEmail: config.bootstrapAdministratorEmail,
      clock: runtimeClock,
      dispatches: repository,
      documentLimits: config.documentLimits ?? defaultDocumentLimits,
    credentialAccepted: config.credentialAccepted,
    storageQuota: config.storageQuota ?? null,
      documents: new PostgresArtifactDataRepository(
        database,
        config.installationId,
      ),
      library: new PostgresArtifactLibraryRepository(
        database,
        config.installationId,
      ),
      files: new PostgresUploadedFileRepository(database, config.installationId),
      presence: new PostgresPagePresenceRepository(database, config.installationId),
      externalApiBearerVerifier: config.externalApiBearerVerifier ?? null,
      externalMcpBearerVerifier: config.externalMcpBearerVerifier ?? null,
      externalMcpOAuthVerifier: config.externalMcpOAuthVerifier ?? null,
      groupRolePolicy: config.groupRolePolicy ?? null,
      ids: new SystemIdGenerator(),
      identityRepository,
      installationId: config.installationId,
      gitHistory: {read: () => applicationGitHistory.read()},
      interactiveIdentityProvider: config.interactiveIdentityProvider ?? null,
      localBootstrapCredential: config.localBootstrapCredential ?? null,
      protectBootstrapAdministrator: false,
      repository,
      sessionLifetimeMilliseconds: config.sessionLifetimeMilliseconds,
      staging,
      stagingCleanupPolicy,
    };
    if (config.externalIdentityAdmissionPolicy !== undefined) {
      Object.assign(applicationAdapters, {externalIdentityAdmissionPolicy: config.externalIdentityAdmissionPolicy});
    }
    if (gitHistoryProvider !== null) {
      Object.assign(applicationAdapters, {gitHistoryProvider});
    }
    const applicationLayer = createApplicationLayer(applicationAdapters);
    const resources = Layer.effectDiscard(Effect.acquireRelease(
      Effect.void,
      () => Effect.promise(async () => {
        await Promise.all([connectedObjectStorage.close(), closeDatabase()]);
      }),
    ));
    const telemetry = config.telemetry ??
      Layer.mergeAll(processMetricsLayer(), otlpLayer({
        deploymentMode: "external-storage",
        installationId: config.installationId,
        serviceVersion: config.serviceVersion ?? "0.0.0",
      })).pipe(Layer.provideMerge(structuredLoggingLayer));
    const logAnnotations = Layer.succeed(
      References.CurrentLogAnnotations,
      config.logAnnotations ?? {},
    );
    applicationRuntime = ManagedRuntime.make(
      Layer.mergeAll(applicationLayer, resources, telemetry, logAnnotations),
    );
    await applicationRuntime.context();
    const readyRuntime = applicationRuntime;
    if (
      configuredGitHistory !== null &&
      gitHistoryIdentityStore !== null &&
      gitHistoryProvider !== null
    ) {
      gitHistoryMonitor = startGitHistoryCapabilityMonitor(readyRuntime, {
        clock: runtimeClock,
        identity: configuredGitHistory.identity,
        identityStore: gitHistoryIdentityStore,
        initialCapability: configuredGitHistory.capability,
        providerHealth: config.gitHistoryHealthProbe ??
          new CloudflareArtifactsRestHealthProbe({
            apiToken: configuredGitHistory.apiToken,
            identity: configuredGitHistory.identity,
          }),
      });
      applicationGitHistory = gitHistoryMonitor.reader;
      gitHistoryWorker = await startGitHistoryMirrorWorker({
        blobs,
        capability: applicationGitHistory,
        installationId: config.installationId,
        provider: gitHistoryProvider,
        store: repository,
      });
    }
    const appDependenciesWithoutOAuth = {
      applicationRuntime: readyRuntime,
      blobs,
      browserAccess: config.browserAccess,
      completedRequestLogSampleRate:
        config.completedRequestLogSampleRate ??
          defaultCompletedRequestLogSampleRate,
      contentDomain: config.contentDomain,
      defaultAppearance: config.defaultAppearance ?? builtInAppearance,
      gitHistory: gitHistoryMonitor?.reader ??
        fixedGitHistoryCapabilityReader(gitHistory.capability),
      readiness: () => externalStorageReadiness(database, connectedObjectStorage),
      trustedApplicationOrigin: config.applicationOrigin ?? null,
      webAssets: createNodeWebAssetStore(),
    };
    let appDependencies: HttpAppDependencies = appDependenciesWithoutOAuth;
    if (config.apiOAuthResource !== undefined) {
      appDependencies = {
        ...appDependencies,
        apiOAuthResource: config.apiOAuthResource,
      };
    }
    if (config.mcpOAuthResource !== undefined) {
      appDependencies = {
        ...appDependencies,
        mcpOAuthResource: config.mcpOAuthResource,
      };
    }
    if (config.workspaceAccess !== undefined) {
      appDependencies = {
        ...appDependencies,
        workspaceAccess: config.workspaceAccess,
      };
    }
    const closeCleanupSchedule = stagingCleanupPolicy.schedule === "background"
      ? startStagingCleanupSchedule(readyRuntime, stagingCleanupPolicy)
      : null;
    return {
      app: createHttpApp(config.runtimeLifecycle === undefined
        ? appDependencies
        : {...appDependencies, runtimeLifecycle: config.runtimeLifecycle}),
      cleanupStaging: (limit) => runStagingCleanupPass(readyRuntime, limit),
      forgetCredential: (tokenDigest) => readyRuntime.runPromise(
        InstallationAccessService.use((access) => access.forgetCredential(tokenDigest)),
      ),
      syncDirectory: (directory, policy) =>
        runDirectorySyncPass(readyRuntime, directory, policy),
      close: async () => {
        if (closeCleanupSchedule !== null) await closeCleanupSchedule();
        if (gitHistoryWorker !== null) await gitHistoryWorker.close();
        if (gitHistoryMonitor !== null) await gitHistoryMonitor.close();
        await readyRuntime.dispose();
      },
    };
  } catch (cause) {
    if (gitHistoryWorker !== null) await gitHistoryWorker.close();
    if (gitHistoryMonitor !== null) await gitHistoryMonitor.close();
    if (applicationRuntime === null) {
      await Promise.all([
        objectStorage?.close() ?? Promise.resolve(),
        closeDatabase(),
      ]);
    } else {
      await applicationRuntime.dispose();
    }
    throw cause;
  }
}

/** Probe the database, its schema, and the object storage of one process. */
export async function externalStorageReadiness(
  database: PostgresDatabase,
  objectStorage: ObjectStorageProvider,
) {
  const [databaseResult, migrationResult, objectStorageResult] = await Promise.all([
    readinessComponent(() => database.health()),
    readinessComponent(async () => {
      const migrations = await database.migrationStatus();
      if (migrations.compatibility !== "current") {
        throw new Error("The database schema is not compatible with this build.");
      }
    }),
    readinessComponent((signal) => objectStorage.readiness(signal)),
  ]);
  const status = databaseResult.status === "ready"
    && migrationResult.status === "ready"
    && objectStorageResult.status === "ready"
    ? "ready" as const
    : "not_ready" as const;
  return {
    components: {
      configuration: readyComponent,
      database: databaseResult,
      migrations: migrationResult,
      objectStorage: objectStorageResult,
    },
    status,
  };
}

const readyComponent = {
  latencyMilliseconds: 0,
  status: "ready" as const,
};

async function readinessComponent(
  probe: (signal: AbortSignal) => Promise<void>,
): Promise<{readonly latencyMilliseconds: number; readonly status: "ready" | "unavailable"}> {
  const startedAt = performance.now();
  const controller = new AbortController();
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      probe(controller.signal),
      new Promise<never>((_resolve, reject) => {
        timeout = setTimeout(() => {
          controller.abort();
          reject(new Error("Readiness probe timed out."));
        }, 3_000);
      }),
    ]);
    return {
      latencyMilliseconds: performance.now() - startedAt,
      status: "ready",
    };
  } catch {
    return {
      latencyMilliseconds: performance.now() - startedAt,
      status: "unavailable",
    };
  } finally {
    if (timeout !== undefined) clearTimeout(timeout);
  }
}
