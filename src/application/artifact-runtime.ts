import {createHash} from "node:crypto";

import {Context, DateTime, Effect, Layer, type Schema} from "effect";

import type {ApplicationClock} from "./application-clock.js";
import {type FindDocumentConsent, readCallerConsent} from "./artifact-consent.js";
import {ArtifactVisibilityService} from "./artifact-visibility.js";
import {
  type AuthorizationOperations,
  AuthorizationService,
} from "./authorization.js";
import {parseIdempotencyKey} from "./idempotency-key.js";
import {type DeclaredProjectFiles, describeProjectFiles} from "./project-files.js";
import {
  type ProjectManagementFailure,
  ProjectManagementService,
} from "./project-management.js";
import {parseRuntimeDeclaration} from "./runtime-declaration.js";
import {
  type ConsentState,
  consentStates,
  type DocumentLimits,
  type DocumentQuotaUsage,
  type DocumentUsage,
  type RuntimeViewer,
} from "../core/artifact-data.js";
import {
  type ArtifactRuntime,
  type ArtifactRuntimeChange,
  declaredCapabilities,
  managesArtifactRuntime,
} from "../core/artifact-runtime.js";
import {
  type ArtifactMutationConflict,
  type ArtifactNotFound,
  type ArtifactRepositoryFailure,
  AuthorizationDenied,
  ConsentRequired,
  type IdempotencyConflict,
  type InvalidIdempotencyKey,
  type InvalidRuntimeDeclaration,
  RuntimeNotDeclared,
} from "../core/errors.js";
import {
  isInteractiveSessionPrincipal,
  type Principal,
} from "../core/identity.js";
import type {
  ChangeArtifactRuntime,
  IdGenerator,
  RecordDocumentConsent,
} from "../core/ports.js";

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
  readonly ids: Pick<IdGenerator, "visitorId">;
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
    readonly findConsent: FindDocumentConsent;
    readonly findDocumentUsage: (
      artifactId: string,
    ) => Effect.Effect<DocumentUsage, ArtifactRepositoryFailure>;
    readonly findRuntime: (
      projectId: string,
      artifactId: string,
    ) => Effect.Effect<ArtifactRuntime, ArtifactRepositoryFailure>;
    readonly recordConsent: (
      command: RecordDocumentConsent,
    ) => Effect.Effect<boolean, ArtifactRepositoryFailure>;
  };
}

/** The answer of one person to the declaration that they read. */
export interface AnswerConsentCommand extends ReadArtifactRuntimeCommand {
  readonly declarationHash: string;
  /** The separate answer to the question about the person's email address. */
  readonly emailGranted: boolean;
  readonly granted: boolean;
}

/** The stored answer of one person. */
export interface ConsentAnswer {
  readonly consent: ConsentState;
  readonly declarationHash: string;
}

/** The declaration of one artifact with the state that a caller can read. */
export interface ArtifactRuntimeState extends ArtifactRuntime {
  /** Whether a page can use the documents for the caller. */
  readonly consent: ConsentState;
  /** Whether the page can also get the email address of the caller. */
  readonly emailGranted: boolean;
  /** Null if the declaration does not name the capability projectFiles. */
  readonly projectFiles: DeclaredProjectFiles | null;
  readonly usage: DocumentQuotaUsage;
  readonly viewer: RuntimeViewer;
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
  /** Store whether the person accepts the current declaration. */
  readonly answerConsent: (
    command: AnswerConsentCommand,
  ) => Effect.Effect<
    ConsentAnswer,
    ArtifactRuntimeFailure | ConsentRequired | RuntimeNotDeclared
  >;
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
      const consent = yield* readCallerConsent(
        repository.findConsent,
        command.principal,
        runtime,
      );
      const {projectFiles} = declaredCapabilities(runtime.declaration);
      const state: ArtifactRuntimeState = {
        ...runtime,
        consent: consent.state,
        emailGranted: consent.emailGranted,
        projectFiles: projectFiles === undefined
          ? null
          : yield* describeProjectFiles(
            visibility,
            command.principal,
            artifact.projectId,
            projectFiles.artifacts,
          ),
        usage: {
          ...usage,
          maximumDocumentBytes: limits.artifactBytes,
          maximumDocumentCount: limits.artifactDocuments,
        },
        viewer: {
          manager: managesArtifactRuntime(command.principal, artifact),
          visitorId: consent.visitorId,
        },
      };
      return state;
    },
  );

  const answerConsent = Effect.fn("ArtifactRuntimeService.answerConsent")(
    function*(command: AnswerConsentCommand) {
      const {declarationHash, emailGranted, granted, principal} = command;
      const {ids, repository} = dependencies;
      const artifact = yield* requireArtifact(command);
      yield* authorization.requireArtifactRead(principal);
      if (!isInteractiveSessionPrincipal(principal)) {
        return yield* new AuthorizationDenied({
          message: "Only a person in a browser session can answer a declaration.",
        });
      }
      const current = yield* repository.findRuntime(
        artifact.projectId,
        artifact.id,
      );
      if (current.declarationHash === null) {
        return yield* new RuntimeNotDeclared({
          message: "The artifact has no runtime declaration.",
        });
      }
      const recorded = yield* repository.recordConsent({
        answeredAt: DateTime.formatIso(yield* dependencies.clock.now),
        artifactId: artifact.id,
        declarationHash,
        emailGranted: granted && emailGranted &&
          declaredCapabilities(current.declaration).profile?.email === true,
        granted,
        principalId: principal.id,
        visitorId: ids.visitorId(),
      });
      if (!recorded) {
        return yield* new ConsentRequired({
          message: "The answer is not for the current declaration. Read it again.",
        });
      }
      const answer: ConsentAnswer = {
        consent: granted ? consentStates.granted : consentStates.refused,
        declarationHash,
      };
      return answer;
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

  return ArtifactRuntimeService.of({answerConsent, changeRuntime, getRuntime});
}
