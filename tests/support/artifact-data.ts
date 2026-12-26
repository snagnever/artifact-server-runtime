import {createHash} from "node:crypto";
import {mkdtemp, rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import path from "node:path";
import {DatabaseSync, type SQLOutputValue} from "node:sqlite";

import {Effect, Layer, ManagedRuntime, Redacted, Result, type Schema} from "effect";

import {
  ArtifactDataService,
  documentWriteModes,
  type ReadDocumentCommand,
} from "../../src/application/artifact-data.js";
import {ArtifactManagementService} from "../../src/application/artifact-management.js";
import {ArtifactRuntimeService} from "../../src/application/artifact-runtime.js";
import {StagedUploadService} from "../../src/application/staged-upload.js";
import type {DocumentLimits} from "../../src/core/artifact-data.js";
import {defaultDocumentLimits, documentScopes} from "../../src/core/artifact-data.js";
import {
  membershipRoles,
  type MembershipRole,
  type Principal,
  type PrincipalCapability,
  principalCredentials,
  principalKinds,
} from "../../src/core/identity.js";
import type {ArtifactRecord} from "../../src/core/model.js";
import {SystemClock, SystemIdGenerator} from "../../src/core/system.js";
import {createArtifactDataLayer} from "../../src/local/create-artifact-data-layer.js";
import {createLocalApplicationLayer} from "../../src/local/create-local-application-layer.js";
import {LocalBlobStore} from "../../src/storage/local-blob-store.js";
import {LocalStagingStore} from "../../src/storage/local-staging-store.js";
import {SqliteArtifactDataRepository} from "../../src/storage/sqlite-artifact-data-repository.js";
import {SqliteArtifactRepository} from "../../src/storage/sqlite-artifact-repository.js";
import {SqliteIdentityRepository} from "../../src/storage/sqlite-identity-repository.js";

const installationId = "document-installation";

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
    installationId,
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
    installationId,
    kind: principalKinds.service,
    membershipRole: membershipRoles.member,
  };
}

/** Values of one change that most tests leave at their defaults. */
export interface ChangeOptions {
  readonly expectedRevision?: number | null;
  readonly scope?: ReadDocumentCommand["scope"];
}

type DataRuntime = ManagedRuntime.ManagedRuntime<
  | ArtifactDataService
  | ArtifactManagementService
  | ArtifactRuntimeService
  | StagedUploadService,
  never
>;

/** The document service over one temporary installation with one artifact. */
export class ArtifactDataFixture {
  readonly artifact: ArtifactRecord;
  readonly databasePath: string;
  readonly #close: () => Promise<void>;
  readonly #runtime: DataRuntime;

  private constructor(
    artifact: ArtifactRecord,
    databasePath: string,
    runtime: DataRuntime,
    close: () => Promise<void>,
  ) {
    this.artifact = artifact;
    this.databasePath = databasePath;
    this.#runtime = runtime;
    this.#close = close;
  }

  /** Publish one artifact as its owner. */
  static async start(
    owner: Principal,
    limits: Partial<DocumentLimits> = {},
  ): Promise<ArtifactDataFixture> {
    const directory = await mkdtemp(path.join(tmpdir(), "artifact-data-"));
    const databasePath = path.join(directory, "artifact-server.db");
    const repository = new SqliteArtifactRepository(databasePath, installationId);
    const identityRepository = new SqliteIdentityRepository(databasePath);
    const documents = new SqliteArtifactDataRepository(databasePath);
    const clock = new SystemClock();
    const ids = new SystemIdGenerator();
    const runtime = ManagedRuntime.make(
      createArtifactDataLayer({
        clock,
        documents,
        ids,
        limits: {...defaultDocumentLimits, ...limits},
        runtimes: repository,
      }).pipe(Layer.provideMerge(createLocalApplicationLayer({
        apiToken: Redacted.make("document-api-token"),
        blobs: new LocalBlobStore(path.join(directory, "blobs")),
        bootstrapAdministratorEmail: "admin@example.test",
        clock,
        dispatches: repository,
        externalApiBearerVerifier: null,
        externalMcpBearerVerifier: null,
        externalMcpOAuthVerifier: null,
        ids,
        identityRepository,
        installationId,
        interactiveIdentityProvider: null,
        localBootstrapCredential: null,
        protectBootstrapAdministrator: false,
        repository,
        staging: new LocalStagingStore(path.join(directory, "staging")),
      }))),
    );
    return new ArtifactDataFixture(
      await publishPage(runtime, owner),
      databasePath,
      runtime,
      async () => {
        await runtime.dispose();
        documents.close();
        identityRepository.close();
        repository.close();
        await rm(directory, {force: true, recursive: true});
      },
    );
  }

  close(): Promise<void> {
    return this.#close();
  }

  /** Run one operation and return its result or the tag of its failure. */
  async attempt<Value, Failure extends {readonly _tag: string}>(
    operation: Effect.Effect<Value, Failure, ArtifactDataService>,
  ): Promise<Value | Failure["_tag"]> {
    const result = await this.#runtime.runPromise(Effect.result(operation));
    return Result.isSuccess(result) ? result.success : result.failure._tag;
  }

  /** Set or remove the declaration as one of its managers. */
  async declare(principal: Principal, declaration: Schema.Json): Promise<void> {
    await this.#runtime.runPromise(ArtifactRuntimeService.use((runtime) =>
      runtime.changeRuntime({
        ...this.#target(principal),
        declaration,
        expectedCurrentVersionId: this.artifact.currentVersionId,
        idempotencyKey: `declare-${crypto.randomUUID()}`,
      })
    ));
  }

  async deleteArtifact(principal: Principal): Promise<void> {
    await this.#runtime.runPromise(ArtifactManagementService.use((management) =>
      management.deleteArtifact({
        ...this.#target(principal),
        expectedCurrentVersionId: this.artifact.currentVersionId,
        idempotencyKey: `delete-${crypto.randomUUID()}`,
      })
    ));
  }

  collections(principal: Principal, scope: ReadDocumentCommand["scope"] = "shared") {
    return this.attempt(ArtifactDataService.use((data) =>
      data.listCollections({...this.#target(principal), scope})
    ));
  }

  delete(
    principal: Principal,
    collection: string,
    documentId: string,
    options: ChangeOptions = {},
  ) {
    return this.attempt(ArtifactDataService.use((data) => data.deleteDocument({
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
    return this.attempt(ArtifactDataService.use((data) =>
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
    return this.attempt(ArtifactDataService.use((data) => data.listDocuments({
      ...this.#target(principal),
      after: options.after ?? null,
      collection,
      limit: options.limit ?? 100,
      scope: options.scope ?? documentScopes.shared,
    })));
  }

  merge(
    principal: Principal,
    collection: string,
    documentId: string,
    value: Schema.Json,
    options: ChangeOptions = {},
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
    options: ChangeOptions = {},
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

  usage(principal: Principal) {
    return this.attempt(ArtifactDataService.use((data) =>
      data.getUsage(this.#target(principal))
    ));
  }

  /** Read stored rows without the application. */
  rows(sql: string): readonly Record<string, SQLOutputValue>[] {
    const database = new DatabaseSync(this.databasePath, {readOnly: true});
    try {
      return database.prepare(sql).all();
    } finally {
      database.close();
    }
  }

  /** Change stored rows without the application. */
  execute(sql: string): void {
    const database = new DatabaseSync(this.databasePath);
    try {
      database.exec(sql);
    } finally {
      database.close();
    }
  }

  #target(principal: Principal) {
    return {
      artifactId: this.artifact.id,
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
    options: ChangeOptions,
  ) {
    return this.attempt(ArtifactDataService.use((data) => data.writeDocument({
      ...this.#target(principal),
      collection,
      documentId,
      expectedRevision: options.expectedRevision ?? null,
      mode,
      scope: options.scope ?? documentScopes.shared,
      value,
    })));
  }
}

async function publishPage(
  runtime: DataRuntime,
  owner: Principal,
): Promise<ArtifactRecord> {
  const bytes = new TextEncoder().encode("<!doctype html><title>Poll</title>");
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
        target: {
          accessSetting: "account_required",
          kind: "new_artifact",
          name: "Poll",
        },
        uploadId: upload.id,
      });
    })
  ));
  return published.artifact;
}
