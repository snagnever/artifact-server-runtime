import {createHash} from "node:crypto";

import {Context, DateTime, Effect, Layer, type Schema} from "effect";

import type {ApplicationClock} from "./application-clock.js";
import {ArtifactVisibilityService} from "./artifact-visibility.js";
import {
  type AuthorizationOperations,
  AuthorizationService,
} from "./authorization.js";
import {parseIdempotencyKey} from "./idempotency-key.js";
import {
  type ProjectManagementFailure,
  ProjectManagementService,
} from "./project-management.js";
import {parseRuntimeDeclaration} from "./runtime-declaration.js";
import type {
  DocumentLimits,
  DocumentQuotaUsage,
  DocumentUsage,
} from "../core/artifact-data.js";
import {
  type ArtifactRuntime,
  type ArtifactRuntimeChange,
  managesArtifactRuntime,
} from "../core/artifact-runtime.js";
import {
  type ArtifactMutationConflict,
  type ArtifactNotFound,
  type ArtifactRepositoryFailure,
  AuthorizationDenied,
  type IdempotencyConflict,
  type InvalidIdempotencyKey,
  type InvalidRuntimeDeclaration,
} from "../core/errors.js";
import type {Principal} from "../core/identity.js";
import type {ChangeArtifactRuntime} from "../core/ports.js";

/** Input for reading one artifact's runtime declaration. */
export interface ReadArtifactRuntimeCommand {
  readonly artifactId: string;
  readonly principal: Principal;
  readonly projectId: string | null;
}

/** Input for setting or removing one artifact's runtime declaration. */
export interface ChangeArtifactRuntimeCommand extends ReadArtifactRuntimeCommand {
  /** The unvalidated declaration, or null to remove the stored one. */
  readonly declaration: Schema.Json;
  readonly expectedCurrentVersionId: string;
  readonly idempotencyKey: string;
}

/** Persistence required by the artifact runtime. */
export interface ArtifactRuntimeDependencies {
  readonly clock: ApplicationClock;
  readonly limits: DocumentLimits;
  readonly repository: {
    readonly changeRuntime: (
      command: ChangeArtifactRuntime,
    ) => Effect.Effect<
      ArtifactRuntimeChange,
      | ArtifactMutationConflict
      | ArtifactNotFound
      | ArtifactRepositoryFailure
      | IdempotencyConflict
    >;
    readonly findDocumentUsage: (
      artifactId: string,
    ) => Effect.Effect<DocumentUsage, ArtifactRepositoryFailure>;
    readonly findRuntime: (
      projectId: string,
      artifactId: string,
    ) => Effect.Effect<ArtifactRuntime, ArtifactRepositoryFailure>;
  };
}

/** The declaration of one artifact with the use of its document quota. */
export interface ArtifactRuntimeState extends ArtifactRuntime {
  readonly usage: DocumentQuotaUsage;
}

/** Expected failures of the artifact runtime operations. */
export type ArtifactRuntimeFailure =
  | ArtifactMutationConflict
  | ArtifactNotFound
  | ArtifactRepositoryFailure
  | AuthorizationDenied
  | IdempotencyConflict
  | InvalidIdempotencyKey
  | InvalidRuntimeDeclaration
  | ProjectManagementFailure;

interface ArtifactRuntimeOperations {
  readonly changeRuntime: (
    command: ChangeArtifactRuntimeCommand,
  ) => Effect.Effect<ArtifactRuntimeChange, ArtifactRuntimeFailure>;
  readonly getRuntime: (
    command: ReadArtifactRuntimeCommand,
  ) => Effect.Effect<ArtifactRuntimeState, ArtifactRuntimeFailure>;
}

/** Reads and changes the runtime declaration of an artifact. */
export class ArtifactRuntimeService extends Context.Service<
  ArtifactRuntimeService,
  ArtifactRuntimeOperations
>()("artifact-server/application/ArtifactRuntimeService") {
  /** Construct the artifact runtime from deployment-neutral persistence. */
  static readonly layer = (
    dependencies: ArtifactRuntimeDependencies,
  ): Layer.Layer<
    ArtifactRuntimeService,
    never,
    ArtifactVisibilityService | AuthorizationService | ProjectManagementService
  > =>
    Layer.effect(
      ArtifactRuntimeService,
      Effect.gen(function*() {
        const authorization = yield* AuthorizationService;
        const projects = yield* ProjectManagementService;
        const visibility = yield* ArtifactVisibilityService;
        return makeArtifactRuntimeService(
          dependencies,
          authorization,
          projects,
          visibility,
        );
      }),
    );
}

function makeArtifactRuntimeService(
  dependencies: ArtifactRuntimeDependencies,
  authorization: AuthorizationOperations,
  projects: ProjectManagementService["Service"],
  visibility: ArtifactVisibilityService["Service"],
): ArtifactRuntimeOperations {
  const requireArtifact = Effect.fn("ArtifactRuntimeService.requireArtifact")(
    function*({artifactId, principal, projectId}: ReadArtifactRuntimeCommand) {
      const project = projectId === null
        ? yield* projects.resolveActiveProject({principal, projectId})
        : yield* projects.getProject({principal, projectId});
      return yield* visibility.requireArtifact(principal, project.id, artifactId);
    },
  );

  const getRuntime = Effect.fn("ArtifactRuntimeService.getRuntime")(
    function*(command: ReadArtifactRuntimeCommand) {
      const artifact = yield* requireArtifact(command);
      yield* authorization.requireArtifactRead(command.principal);
      const {limits, repository} = dependencies;
      const [runtime, usage] = yield* Effect.all([
        repository.findRuntime(artifact.projectId, artifact.id),
        repository.findDocumentUsage(artifact.id),
      ], {concurrency: "unbounded"});
      const state: ArtifactRuntimeState = {
        ...runtime,
        usage: {
          ...usage,
          maximumDocumentBytes: limits.artifactBytes,
          maximumDocumentCount: limits.artifactDocuments,
        },
      };
      return state;
    },
  );

  const changeRuntime = Effect.fn("ArtifactRuntimeService.changeRuntime")(
    function*(command: ChangeArtifactRuntimeCommand) {
      const artifact = yield* requireArtifact(command);
      yield* authorization.requireArtifactManagement(command.principal);
      if (!managesArtifactRuntime(command.principal, artifact)) {
        return yield* new AuthorizationDenied({
          message:
            "Only the artifact's owner or an administrator can change its runtime declaration.",
        });
      }
      const idempotencyKey = yield* parseIdempotencyKey(command.idempotencyKey);
      const runtime = command.declaration === null
        ? null
        : yield* parseRuntimeDeclaration(command.declaration);
      return yield* dependencies.repository.changeRuntime({
        artifactId: artifact.id,
        authorizedByPrincipalId: command.principal.authorizedByPrincipalId,
        createdAt: DateTime.formatIso(yield* dependencies.clock.now),
        expectedCurrentVersionId: command.expectedCurrentVersionId,
        idempotencyKey,
        inputDigest: createHash("sha256").update(JSON.stringify({
          artifactId: artifact.id,
          declarationHash: runtime?.declarationHash ?? null,
          expectedCurrentVersionId: command.expectedCurrentVersionId,
          operation: "change_runtime",
          principalId: command.principal.id,
          projectId: artifact.projectId,
        })).digest("hex"),
        principalId: command.principal.id,
        projectId: artifact.projectId,
        runtime,
      });
    },
  );

  return ArtifactRuntimeService.of({changeRuntime, getRuntime});
}
