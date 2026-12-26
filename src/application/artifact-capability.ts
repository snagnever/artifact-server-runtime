import {Context, Effect, Layer} from "effect";

import {type FindDocumentConsent, readCallerConsent} from "./artifact-consent.js";
import {
  ArtifactVisibilityService,
  type VisibleArtifact,
} from "./artifact-visibility.js";
import {AuthorizationService} from "./authorization.js";
import {
  type ProjectManagementFailure,
  ProjectManagementService,
} from "./project-management.js";
import {consentStates} from "../core/artifact-data.js";
import {
  type ArtifactRuntime,
  declaredCapabilities,
  managesArtifactRuntime,
  type RuntimeCapabilities,
  type RuntimeCapabilityName,
} from "../core/artifact-runtime.js";
import {
  type ArtifactNotFound,
  type ArtifactRepositoryFailure,
  type AuthorizationDenied,
  ConsentRequired,
  RuntimeNotDeclared,
} from "../core/errors.js";
import type {Principal} from "../core/identity.js";

/** Selects the artifact whose page or agent uses a capability. */
export interface CapabilityCommand {
  readonly artifactId: string;
  readonly principal: Principal;
  readonly projectId: string | null;
}

/** One declared capability that the caller can use now. */
export interface AdmittedCapability<Name extends RuntimeCapabilityName> {
  readonly artifact: VisibleArtifact;
  readonly declarationHash: string;
  /** Whether the person also accepted that the page gets the email address. */
  readonly emailGranted: boolean;
  readonly manager: boolean;
  readonly settings: NonNullable<RuntimeCapabilities[Name]>;
  /** Null for a caller without a browser session. */
  readonly visitorId: string | null;
}

/** Expected failures of the check that precedes each use of a capability. */
export type CapabilityFailure =
  | ArtifactNotFound
  | ArtifactRepositoryFailure
  | AuthorizationDenied
  | ConsentRequired
  | ProjectManagementFailure
  | RuntimeNotDeclared;

/** Persistence that the check of a capability reads. */
export interface ArtifactCapabilityDependencies {
  readonly findConsent: FindDocumentConsent;
  readonly findRuntime: (
    projectId: string,
    artifactId: string,
  ) => Effect.Effect<ArtifactRuntime, ArtifactRepositoryFailure>;
}

interface ArtifactCapabilityOperations {
  /**
   * Admit one use of a capability. The caller must be able to read the
   * artifact, the declaration must name the capability, and a person in a
   * browser session must have accepted the current declaration.
   */
  readonly requireCapability: <Name extends RuntimeCapabilityName>(
    command: CapabilityCommand,
    name: Name,
  ) => Effect.Effect<AdmittedCapability<Name>, CapabilityFailure>;
}

/** The one check that precedes each use of a page capability. */
export class ArtifactCapabilityService extends Context.Service<
  ArtifactCapabilityService,
  ArtifactCapabilityOperations
>()("artifact-server/application/ArtifactCapabilityService") {
  static readonly layer = (
    {findConsent, findRuntime}: ArtifactCapabilityDependencies,
  ): Layer.Layer<
    ArtifactCapabilityService,
    never,
    ArtifactVisibilityService | AuthorizationService | ProjectManagementService
  > =>
    Layer.effect(
      ArtifactCapabilityService,
      Effect.gen(function*() {
        const authorization = yield* AuthorizationService;
        const projects = yield* ProjectManagementService;
        const visibility = yield* ArtifactVisibilityService;

        const requireCapability = Effect.fn(
          "ArtifactCapabilityService.requireCapability",
        )(function*<Name extends RuntimeCapabilityName>(
          {artifactId, principal, projectId}: CapabilityCommand,
          name: Name,
        ): Effect.fn.Return<AdmittedCapability<Name>, CapabilityFailure> {
          const project = projectId === null
            ? yield* projects.resolveActiveProject({principal, projectId})
            : yield* projects.getProject({principal, projectId});
          const artifact = yield* visibility.requireArtifact(
            principal,
            project.id,
            artifactId,
          );
          yield* authorization.requireArtifactRead(principal);
          const runtime = yield* findRuntime(artifact.projectId, artifact.id);
          const settings = declaredCapabilities(runtime.declaration)[name];
          if (settings === undefined || runtime.declarationHash === null) {
            return yield* new RuntimeNotDeclared({
              message:
                `The runtime declaration of the artifact does not name the capability ${name}.`,
            });
          }
          const consent = yield* readCallerConsent(findConsent, principal, runtime);
          if (
            consent.state === consentStates.refused ||
            consent.state === consentStates.required
          ) {
            return yield* new ConsentRequired({
              message:
                "The person has not accepted the current declaration of the artifact.",
            });
          }
          return {
            artifact,
            declarationHash: runtime.declarationHash,
            emailGranted: consent.emailGranted,
            manager: managesArtifactRuntime(principal, artifact),
            settings,
            visitorId: consent.visitorId,
          };
        });

        return ArtifactCapabilityService.of({requireCapability});
      }),
    );
}
