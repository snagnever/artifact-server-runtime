import {createHash} from "node:crypto";
import {mkdtemp, rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import path from "node:path";

import {Effect, ManagedRuntime, Redacted, Result, type Schema} from "effect";

import {
  ArtifactDataService,
  documentWriteModes,
  type ReadDocumentCommand,
} from "../../src/application/artifact-data.js";
import {ArtifactManagementService} from "../../src/application/artifact-management.js";
import type {BatchWrite} from "../../src/application/document-batch.js";
import type {DocumentQuery} from "../../src/application/document-query.js";
import {ArtifactRuntimeService} from "../../src/application/artifact-runtime.js";
import {
  type CommitStagedUploadTarget,
  StagedUploadService,
} from "../../src/application/staged-upload.js";
import {PagePresenceService} from "../../src/application/page-presence.js";
import {UploadedFileService} from "../../src/application/uploaded-files.js";
import type {DeletedDataRemovalService} from
  "../../src/application/deleted-data-removal.js";
import type {ExpiredStagingCleanupService} from
  "../../src/application/expired-staging-cleanup.js";
import type {
  DocumentLimits,
  SelectableRole,
} from "../../src/core/artifact-data.js";
import {defaultDocumentLimits, documentScopes} from "../../src/core/artifact-data.js";
import {
  isInteractiveSessionPrincipal,
  membershipRoles,
  type MembershipRole,
  type Principal,
  type PrincipalCapability,
  principalCredentials,
  principalKinds,
} from "../../src/core/identity.js";
import type {ArtifactRecord} from "../../src/core/model.js";
import type {BlobStore, Clock} from "../../src/core/ports.js";
import {cleanupPass, defaultStagingCleanupPolicy} from
  "../../src/lifecycle/staging-cleanup.js";
import {SystemClock, SystemIdGenerator} from "../../src/core/system.js";
import {createApplicationLayer} from "../../src/local/create-local-application-layer.js";
import {LocalBlobStore} from "../../src/storage/local-blob-store.js";
import {LocalStagingStore} from "../../src/storage/local-staging-store.js";
import {
  documentInstallationId,
  type DocumentStorage,
  openSqliteDocumentStorage,
  type StoredRow,
} from "./document-storage.js";

/** A person in a browser session. */
export function browserPerson(
  id: string,
  membershipRole: MembershipRole = membershipRoles.member,
): Principal {
  return {
    authorizedByPrincipalId: null,
    capabilities: [],
    credential: principalCredentials.applicationSession,
    displayName: id,
    id,
    installationId: documentInstallationId,
    kind: principalKinds.human,
    membershipRole,
  };
}

/** A service key with the given capabilities. */
export function serviceKey(
  id: string,
  capabilities: readonly PrincipalCapability[],
): Principal {
  return {
    authorizedByPrincipalId: "administrator",
    capabilities,
    displayName: id,
    id,
    installationId: documentInstallationId,
    kind: principalKinds.service,
    membershipRole: membershipRoles.member,
  };
}

/** Values of one change that most tests leave at their defaults. */
export interface ChangeOptions {
  readonly expectedRevision?: number | null;
  readonly scope?: ReadDocumentCommand["scope"];
}

type DocumentServices =
  | ArtifactDataService
  | DeletedDataRemovalService
  | ExpiredStagingCleanupService
  | ArtifactManagementService
  | ArtifactRuntimeService
  | PagePresenceService
  | StagedUploadService
  | UploadedFileService;

type DataRuntime = ManagedRuntime.ManagedRuntime<DocumentServices, never>;

interface DocumentServer {
  readonly blobs: BlobStore;
  readonly close: () => Promise<void>;
  readonly runtime: DataRuntime;
}

/** Values of one write that most tests leave at their defaults. */
export interface WriteOptions extends ChangeOptions {
  readonly idempotencyKey?: string;
}

/** A clock that stands still until a test sets another time. */
export class TestClock implements Clock {
  #time: Date;

  constructor(time: string) {
    this.#time = new Date(time);
  }

  now(): Date {
    return this.#time;
  }

  set(time: string): void {
    this.#time = new Date(time);
  }
}

/** The page of an artifact when a test does not choose another one. */
export const pollPage = "<!doctype html><title>Poll</title>";

/** The document service of one server process, with one artifact. */
export class ArtifactDataFixture {
  readonly artifact: ArtifactRecord;
  readonly storage: DocumentStorage;
  /** The people whose acceptance of the current declaration is on its way. */
  readonly #accepted = new Map<string, Promise<unknown>>();
  readonly #asRole: SelectableRole | null;
  readonly #limits: Partial<DocumentLimits>;
  readonly #servers: DocumentServer[];

  private constructor(
    artifact: ArtifactRecord,
    storage: DocumentStorage,
    limits: Partial<DocumentLimits>,
    server: DocumentServer,
    asRole: SelectableRole | null = null,
  ) {
    this.#asRole = asRole;
    this.artifact = artifact;
    this.storage = storage;
    this.#limits = limits;
    this.#servers = [server];
  }

  /** Publish one artifact as its owner, by default on SQLite. */
  static async start(
    owner: Principal,
    limits: Partial<DocumentLimits> = {},
    openStorage: () => Promise<DocumentStorage> = openSqliteDocumentStorage,
    clock: Clock = new SystemClock(),
  ): Promise<ArtifactDataFixture> {
    const storage = await openStorage();
    const server = await startDocumentServer(storage, limits, clock);
    return new ArtifactDataFixture(
      await publishPage(server.runtime, owner),
      storage,
      limits,
      server,
    );
  }

  /** Use an artifact that another process published. */
  static async attach(
    artifact: ArtifactRecord,
    storage: DocumentStorage,
    limits: Partial<DocumentLimits>,
  ): Promise<ArtifactDataFixture> {
    return new ArtifactDataFixture(
      artifact,
      storage,
      limits,
      await startDocumentServer(storage, limits, new SystemClock()),
    );
  }

  /** Publish one more artifact in the installation, on the same server. */
  async sibling(owner: Principal, page = pollPage): Promise<ArtifactDataFixture> {
    const [server] = this.#servers;
    if (server === undefined) throw new Error("The fixture has no server.");
    return new ArtifactDataFixture(
      await publishPage(server.runtime, owner, undefined, page),
      this.storage,
      this.#limits,
      server,
    );
  }

  /** Use the same artifact with the rules of a lower role. */
  as(role: SelectableRole): ArtifactDataFixture {
    const [server] = this.#servers;
    if (server === undefined) throw new Error("The fixture has no server.");
    return new ArtifactDataFixture(
      this.artifact,
      this.storage,
      this.#limits,
      server,
      role,
    );
  }

  /** Read the rules that apply to the caller. */
  rules(principal: Principal) {
    return this.#useDocuments(principal, ArtifactDataService.use((data) =>
      data.describeRules(this.#target(principal))
    ));
  }

  /** Measure the collections that the caller can read. */
  measure(principal: Principal) {
    return this.#useDocuments(principal, ArtifactDataService.use((data) =>
      data.describeUsage(this.#target(principal))
    ));
  }

  /** Read the role and the visitor ID of the caller. */
  identify(principal: Principal) {
    return this.attempt(ArtifactDataService.use((data) =>
      data.identifyCaller(this.#target(principal))
    ));
  }

  /** Start one more server on the same storage. It closes with this fixture. */
  async replica(
    limits: Partial<DocumentLimits> = this.#limits,
    clock: Clock = new SystemClock(),
  ): Promise<ArtifactDataFixture> {
    const server = await startDocumentServer(this.storage, limits, clock);
    this.#servers.push(server);
    return new ArtifactDataFixture(this.artifact, this.storage, limits, server);
  }

  /** Remove expired uploads and deleted data as the background work does. */
  cleanup(limit = 100) {
    return this.#runtime.runPromise(cleanupPass(limit));
  }

  /** The stored files of the first server. */
  get blobs(): BlobStore {
    const [server] = this.#servers;
    if (server === undefined) throw new Error("The fixture has no server.");
    return server.blobs;
  }

  async close(): Promise<void> {
    await Promise.all(this.#servers.map((server) => server.close()));
    await this.storage.close();
  }

  /** Run one operation and return its result or the tag of its failure. */
  async attempt<Value, Failure extends {readonly _tag: string}>(
    operation: Effect.Effect<Value, Failure, DocumentServices>,
  ): Promise<Value | Failure["_tag"]> {
    const result = await this.#runtime.runPromise(Effect.result(operation));
    return Result.isSuccess(result) ? result.success : result.failure._tag;
  }

  /** Answer the declaration with this hash, or the current one, for a person. */
  async answer(
    principal: Principal,
    granted: boolean,
    declarationHash?: string,
    emailGranted = false,
  ) {
    const answered = this.attempt(ArtifactRuntimeService.use((runtime) =>
      Effect.gen({self: this}, function*() {
        const target = this.#target(principal);
        const hash = declarationHash ??
          (yield* runtime.getRuntime(target)).declarationHash ?? "";
        return yield* runtime.answerConsent({
          ...target,
          declarationHash: hash,
          emailGranted,
          granted,
        });
      })
    ));
    this.#accepted.set(principal.id, answered);
    return answered;
  }

  /** Read what the runtime state reports about the consent of the caller. */
  consent(principal: Principal) {
    return this.attempt(ArtifactRuntimeService.use((runtime) =>
      runtime.getRuntime(this.#target(principal))
    ).pipe(Effect.map(({consent}) => consent)));
  }

  /** Set or remove the declaration as one of its managers. */
  async declare(principal: Principal, declaration: Schema.Json): Promise<void> {
    this.#accepted.clear();
    await this.#runtime.runPromise(ArtifactRuntimeService.use((runtime) =>
      runtime.changeRuntime({
        ...this.#target(principal),
        declaration,
        expectedCurrentVersionId: this.artifact.currentVersionId,
        idempotencyKey: `declare-${crypto.randomUUID()}`,
      })
    ));
  }

  /** Publish the next version. The fixture keeps the record of the first one. */
  publishVersion(
    owner: Principal,
    expectedCurrentVersionId = this.artifact.currentVersionId,
    page = pollPage,
  ): Promise<ArtifactRecord> {
    return publishPage(this.#runtime, owner, {
      artifactId: this.artifact.id,
      expectedCurrentVersionId,
      kind: "new_version",
    }, page);
  }

  async deleteArtifact(
    principal: Principal,
    expectedCurrentVersionId = this.artifact.currentVersionId,
  ): Promise<void> {
    await this.#runtime.runPromise(ArtifactManagementService.use((management) =>
      management.deleteArtifact({
        ...this.#target(principal),
        expectedCurrentVersionId,
        idempotencyKey: `delete-${crypto.randomUUID()}`,
      })
    ));
  }

  /**
   * Apply one batch. A refused write gives its index and the tag of its reason.
   */
  batch(
    principal: Principal,
    idempotencyKey: string,
    writes: readonly BatchWrite[],
  ) {
    return this.#useDocuments(principal, ArtifactDataService.use((data) =>
      data.applyBatch({...this.#target(principal), idempotencyKey, writes})
    ).pipe(
      Effect.catchTag("DocumentWriteRejected", ({index, reason}) =>
        Effect.succeed({index, reason: reason._tag})),
    ));
  }

  /** List the collections that changed after a revision. */
  changes(principal: Principal, after: number | null) {
    return this.#useDocuments(principal, ArtifactDataService.use((data) =>
      data.listChanges({...this.#target(principal), after})
    ));
  }

  collections(principal: Principal, scope: ReadDocumentCommand["scope"] = "shared") {
    return this.#useDocuments(principal, ArtifactDataService.use((data) =>
      data.listCollections({...this.#target(principal), scope})
    ));
  }

  delete(
    principal: Principal,
    collection: string,
    documentId: string,
    options: ChangeOptions = {},
  ) {
    return this.#useDocuments(principal, ArtifactDataService.use((data) => data.deleteDocument({
      ...this.#target(principal),
      collection,
      documentId,
      expectedRevision: options.expectedRevision ?? null,
      scope: options.scope ?? documentScopes.shared,
    })));
  }

  get(
    principal: Principal,
    collection: string,
    documentId: string,
    scope: ReadDocumentCommand["scope"] = "shared",
  ) {
    return this.#useDocuments(principal, ArtifactDataService.use((data) =>
      data.getDocument({...this.#target(principal), collection, documentId, scope})
    ));
  }

  list(
    principal: Principal,
    collection: string,
    options: {
      readonly after?: string;
      readonly limit?: number;
      readonly scope?: ReadDocumentCommand["scope"];
    } = {},
  ) {
    return this.#useDocuments(principal, ArtifactDataService.use((data) => data.listDocuments({
      ...this.#target(principal),
      after: options.after ?? null,
      collection,
      limit: options.limit ?? 100,
      scope: options.scope ?? documentScopes.shared,
    })));
  }

  query(
    principal: Principal,
    collection: string,
    options: {
      readonly cursor?: string;
      readonly limit?: number;
      readonly orderBy?: DocumentQuery["orderBy"];
      readonly scope?: ReadDocumentCommand["scope"];
      readonly where?: DocumentQuery["where"];
    } = {},
  ) {
    return this.#useDocuments(principal, ArtifactDataService.use((data) => data.queryDocuments({
      ...this.#target(principal),
      collection,
      cursor: options.cursor ?? null,
      limit: options.limit ?? 100,
      orderBy: options.orderBy ?? null,
      scope: options.scope ?? documentScopes.shared,
      where: options.where ?? [],
    })));
  }

  merge(
    principal: Principal,
    collection: string,
    documentId: string,
    value: Schema.Json,
    options: WriteOptions = {},
  ) {
    return this.#write(
      documentWriteModes.merge,
      principal,
      collection,
      documentId,
      value,
      options,
    );
  }

  set(
    principal: Principal,
    collection: string,
    documentId: string,
    value: Schema.Json,
    options: WriteOptions = {},
  ) {
    return this.#write(
      documentWriteModes.replace,
      principal,
      collection,
      documentId,
      value,
      options,
    );
  }

  /** Run one operation on the uploaded files of the artifact. */
  files<Value, Failure extends {readonly _tag: string}>(
    principal: Principal,
    operation: (
      files: UploadedFileService["Service"],
      target: {
        readonly artifactId: string;
        readonly principal: Principal;
        readonly projectId: string;
      },
    ) => Effect.Effect<Value, Failure>,
  ) {
    return this.#useDocuments(principal, UploadedFileService.use((files) =>
      operation(files, this.#target(principal))
    ));
  }

  /** Show the person with a state, and renew the entry. */
  enter(principal: Principal, state: Schema.Json = {}) {
    return this.#useDocuments(principal, PagePresenceService.use((presence) =>
      presence.enter({...this.#target(principal), state})
    ));
  }

  /** Read the presence and the events after a position. */
  presence(principal: Principal, cursor = "") {
    return this.#useDocuments(principal, PagePresenceService.use((presence) =>
      presence.read({...this.#target(principal), cursor})
    ));
  }

  /** Send one event to the other open pages. */
  sendEvent(principal: Principal, topic: string, value: Schema.Json) {
    return this.#useDocuments(principal, PagePresenceService.use((presence) =>
      presence.send({...this.#target(principal), page: principal.id, topic, value})
    ));
  }

  /** Read the quota use that the runtime state reports. */
  usage(principal: Principal) {
    return this.attempt(ArtifactRuntimeService.use((runtime) =>
      runtime.getRuntime(this.#target(principal))
    ).pipe(Effect.map(({usage}) => usage)));
  }

  /** Read stored rows without the application. */
  rows(sql: string): Promise<readonly StoredRow[]> {
    return this.storage.rows(sql);
  }

  /** Change stored rows without the application. */
  execute(sql: string): Promise<void> {
    return this.storage.execute(sql);
  }

  get #runtime(): DataRuntime {
    const [server] = this.#servers;
    if (server === undefined) throw new Error("The fixture has no server.");
    return server.runtime;
  }

  /**
   * Accept the current declaration for a person who has not answered it here,
   * as Review does before the first request of a page. Then run the operation.
   */
  async #useDocuments<Value, Failure extends {readonly _tag: string}>(
    principal: Principal,
    operation: Effect.Effect<Value, Failure, DocumentServices>,
  ): Promise<Value | Failure["_tag"]> {
    if (isInteractiveSessionPrincipal(principal)) {
      await (this.#accepted.get(principal.id) ?? this.answer(principal, true));
    }
    return this.attempt(operation);
  }

  #target(principal: Principal) {
    return {
      artifactId: this.artifact.id,
      asRole: this.#asRole,
      principal,
      projectId: this.artifact.projectId,
    };
  }

  #write(
    mode: (typeof documentWriteModes)[keyof typeof documentWriteModes],
    principal: Principal,
    collection: string,
    documentId: string,
    value: Schema.Json,
    options: WriteOptions,
  ) {
    return this.#useDocuments(principal, ArtifactDataService.use((data) => data.writeDocument({
      ...this.#target(principal),
      collection,
      documentId,
      expectedRevision: options.expectedRevision ?? null,
      idempotencyKey: options.idempotencyKey ?? null,
      mode,
      scope: options.scope ?? documentScopes.shared,
      value,
    })));
  }
}

/** Compose the application layer of one server process over the storage. */
async function startDocumentServer(
  storage: DocumentStorage,
  limits: Partial<DocumentLimits>,
  clock: Clock,
): Promise<DocumentServer> {
  const directory = await mkdtemp(path.join(tmpdir(), "document-server-"));
  const {close, documents, files, identityRepository, library, presence, repository} =
    await storage.connect();
  const blobs = new LocalBlobStore(path.join(directory, "blobs"));
  const runtime = ManagedRuntime.make(createApplicationLayer({
    apiToken: Redacted.make("document-api-token"),
    blobs,
    bootstrapAdministratorEmail: "admin@example.test",
    clock,
    dispatches: repository,
    documentLimits: {...defaultDocumentLimits, ...limits},
    documents,
    library,
    files,
    presence,
    externalApiBearerVerifier: null,
    externalMcpBearerVerifier: null,
    externalMcpOAuthVerifier: null,
    ids: new SystemIdGenerator(),
    identityRepository,
    installationId: documentInstallationId,
    interactiveIdentityProvider: null,
    localBootstrapCredential: null,
    protectBootstrapAdministrator: false,
    repository,
    staging: new LocalStagingStore(path.join(directory, "staging")),
    stagingCleanupPolicy: defaultStagingCleanupPolicy,
  }));
  return {
    blobs,
    close: async () => {
      await runtime.dispose();
      await close();
      await rm(directory, {force: true, recursive: true});
    },
    runtime,
  };
}

async function publishPage(
  runtime: DataRuntime,
  owner: Principal,
  destination: CommitStagedUploadTarget = {
    accessSetting: "account_required",
    kind: "new_artifact",
    name: "Poll",
  },
  page = pollPage,
): Promise<ArtifactRecord> {
  const bytes = new TextEncoder().encode(page);
  const published = await runtime.runPromise(StagedUploadService.use((uploads) =>
    Effect.gen(function*() {
      const target = {principal: owner, projectId: null};
      const upload = yield* uploads.createUpload({
        ...target,
        entryPath: "index.html",
        files: [{
          mediaType: "text/html; charset=utf-8",
          path: "index.html",
          sha256: createHash("sha256").update(bytes).digest("hex"),
          size: bytes.byteLength,
        }],
      });
      yield* Effect.forEach(upload.files, ({storageToken}) => uploads.uploadFile({
        ...target,
        body: new Blob([bytes]).stream(),
        storageToken,
        uploadId: upload.id,
      }));
      return yield* uploads.commitUpload({
        ...target,
        idempotencyKey: `publish-${crypto.randomUUID()}`,
        target: destination,
        uploadId: upload.id,
      });
    })
  ));
  return published.artifact;
}
