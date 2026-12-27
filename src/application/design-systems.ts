import {Context, DateTime, Effect, Layer} from "effect";

import {
  type DesignSystem,
  type DesignSystemRepository,
  maximumListedDesignSystems,
} from "../core/design-system.js";
import {
  ArtifactNotFound,
  type ArtifactRepositoryFailure,
  type AuthorizationDenied,
} from "../core/errors.js";
import type {Principal} from "../core/identity.js";
import type {ApplicationClock} from "./application-clock.js";
import type {TemplateListCommand} from "./artifact-template.js";
import {ArtifactVisibilityService} from "./artifact-visibility.js";
import {
  type AuthorizationOperations,
  AuthorizationService,
} from "./authorization.js";
import {
  type ProjectManagementFailure,
  ProjectManagementService,
} from "./project-management.js";
import {makeVersionBases} from "./version-base.js";

/** The caller, the project, and the artifact that its pages will follow. */
export interface SetDesignSystemCommand extends TemplateListCommand {
  /** Null removes the choice. */
  readonly artifactId: string | null;
}

/** The choice of one project. */
export interface DesignSystemChoice {
  readonly artifactId: string | null;
  readonly projectId: string;
}

/** Persistence required by design systems, as effects. */
export type DesignSystemStorage = {
  readonly [Operation in keyof DesignSystemRepository]: (
    ...input: Parameters<DesignSystemRepository[Operation]>
  ) => Effect.Effect<
    Awaited<ReturnType<DesignSystemRepository[Operation]>>,
    ArtifactRepositoryFailure
  >;
};

/** Dependencies used to construct the operations of design systems. */
export interface DesignSystemDependencies {
  readonly clock: ApplicationClock;
  readonly storage: DesignSystemStorage;
}

/** Expected failures of the operations of design systems. */
export type DesignSystemFailure =
  | ArtifactNotFound
  | AuthorizationDenied
  | ProjectManagementFailure;

interface DesignSystemOperations {
  /** Read the design systems of the active projects that the caller can read. */
  readonly list: (
    principal: Principal,
  ) => Effect.Effect<readonly DesignSystem[], DesignSystemFailure>;
  /** Choose the design system of a project. */
  readonly set: (
    command: SetDesignSystemCommand,
  ) => Effect.Effect<DesignSystemChoice, DesignSystemFailure>;
}

/**
 * Keeps the artifact that shows how the pages of a project look.
 *
 * The choice changes the pages of every agent in the project, so it needs the
 * permission to manage projects and not only the ownership of the artifact.
 */
export class DesignSystemService extends Context.Service<
  DesignSystemService,
  DesignSystemOperations
>()("artifact-server/application/DesignSystemService") {
  /** Construct the operations over deployment-neutral persistence. */
  static readonly layer = (
    dependencies: DesignSystemDependencies,
  ): Layer.Layer<
    DesignSystemService,
    never,
    ArtifactVisibilityService | AuthorizationService | ProjectManagementService
  > =>
    Layer.effect(
      DesignSystemService,
      Effect.gen(function*() {
        return makeDesignSystemService(
          dependencies,
          yield* AuthorizationService,
          yield* ProjectManagementService,
          yield* ArtifactVisibilityService,
        );
      }),
    );
}

function makeDesignSystemService(
  {clock, storage}: DesignSystemDependencies,
  authorization: AuthorizationOperations,
  projects: ProjectManagementService["Service"],
  visibility: ArtifactVisibilityService["Service"],
): DesignSystemOperations {
  const {resolveProject} = makeVersionBases(authorization, projects, visibility);

  const list = Effect.fn("DesignSystemService.list")(
    function*(principal: Principal) {
      yield* authorization.requireArtifactListing(principal);
      return yield* storage.listDesignSystems(
        visibility.listingScope(principal),
        maximumListedDesignSystems,
      );
    },
  );

  const set = Effect.fn("DesignSystemService.set")(
    function*({artifactId, principal, projectId}: SetDesignSystemCommand) {
      yield* authorization.requireProjectManagement(principal);
      const project = yield* resolveProject(principal, projectId);
      if (artifactId !== null) {
        yield* visibility.requireArtifact(principal, project.id, artifactId);
      }
      const saved = yield* storage.setDesignSystem({
        artifactId,
        chosenAt: DateTime.formatIso(yield* clock.now),
        projectId: project.id,
      });
      // Only a deletion between the check and the change gives this result.
      if (!saved) {
        return yield* new ArtifactNotFound({message: "The artifact does not exist."});
      }
      return {artifactId, projectId: project.id};
    },
  );

  return DesignSystemService.of({list, set});
}
