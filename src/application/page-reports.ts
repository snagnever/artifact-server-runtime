import {Context, DateTime, Effect, Layer} from "effect";

import {managesArtifactRuntime} from "../core/artifact-runtime.js";
import {
  type ArtifactNotFound,
  type ArtifactRepositoryFailure,
  AuthorizationDenied,
} from "../core/errors.js";
import type {
  PageError,
  PageReport,
  PageReportRepository,
} from "../core/page-report.js";
import type {ApplicationClock} from "./application-clock.js";
import {ArtifactVisibilityService} from "./artifact-visibility.js";
import type {TemplateCommand} from "./artifact-template.js";
import {
  type AuthorizationOperations,
  AuthorizationService,
} from "./authorization.js";
import {
  type ProjectManagementFailure,
  ProjectManagementService,
} from "./project-management.js";
import {makeVersionBases} from "./version-base.js";

/** The caller and the artifact of one operation. */
export type PageReportCommand = TemplateCommand;

/** Persistence required by page reports, as effects. */
export type PageReportStorage = {
  readonly [Operation in keyof PageReportRepository]: (
    ...input: Parameters<PageReportRepository[Operation]>
  ) => Effect.Effect<
    Awaited<ReturnType<PageReportRepository[Operation]>>,
    ArtifactRepositoryFailure
  >;
};

/** Dependencies used to construct the operations of page reports. */
export interface PageReportDependencies {
  readonly clock: ApplicationClock;
  readonly storage: PageReportStorage;
}

/** Expected failures of the operations of page reports. */
export type PageReportFailure =
  | ArtifactNotFound
  | AuthorizationDenied
  | ProjectManagementFailure;

interface PageReportOperations {
  /** Read the report. Null without one, or if the caller is not a manager. */
  readonly find: (
    command: PageReportCommand,
  ) => Effect.Effect<PageReport | null, PageReportFailure>;
  /** Replace the report. A version that is not current changes nothing. */
  readonly save: (
    command: PageReportCommand & {
      readonly errors: readonly PageError[];
      readonly versionId: string;
    },
  ) => Effect.Effect<boolean, PageReportFailure>;
}

/**
 * Keeps the errors that a page had when a manager of its artifact opened it, so
 * that the agent of this person can correct them.
 *
 * An error text can contain what the page shows, also private documents of the
 * person who has it open. Only managers therefore send a report and read it.
 */
export class PageReportService extends Context.Service<
  PageReportService,
  PageReportOperations
>()("artifact-server/application/PageReportService") {
  /** Construct the operations over deployment-neutral persistence. */
  static readonly layer = (
    dependencies: PageReportDependencies,
  ): Layer.Layer<
    PageReportService,
    never,
    ArtifactVisibilityService | AuthorizationService | ProjectManagementService
  > =>
    Layer.effect(
      PageReportService,
      Effect.gen(function*() {
        return makePageReportService(
          dependencies,
          yield* AuthorizationService,
          yield* ProjectManagementService,
          yield* ArtifactVisibilityService,
        );
      }),
    );
}

function makePageReportService(
  {clock, storage}: PageReportDependencies,
  authorization: AuthorizationOperations,
  projects: ProjectManagementService["Service"],
  visibility: ArtifactVisibilityService["Service"],
): PageReportOperations {
  const {resolveProject} = makeVersionBases(authorization, projects, visibility);

  const requireArtifact = Effect.fn("PageReportService.requireArtifact")(
    function*({artifactId, principal, projectId}: PageReportCommand) {
      const project = yield* resolveProject(principal, projectId);
      const artifact = yield* visibility.requireArtifact(principal, project.id, artifactId);
      yield* authorization.requireArtifactRead(principal);
      return artifact;
    },
  );

  const find = Effect.fn("PageReportService.find")(
    function*(command: PageReportCommand) {
      const artifact = yield* requireArtifact(command);
      return managesArtifactRuntime(command.principal, artifact)
        ? yield* storage.findPageReport(artifact.id)
        : null;
    },
  );

  const save = Effect.fn("PageReportService.save")(
    function*({errors, versionId, ...command}: Parameters<PageReportOperations["save"]>[0]) {
      const artifact = yield* requireArtifact(command);
      if (!managesArtifactRuntime(command.principal, artifact)) {
        return yield* new AuthorizationDenied({
          message:
            "Only the artifact's owner or an administrator can report the errors of its page.",
        });
      }
      return yield* storage.savePageReport({
        artifactId: artifact.id,
        errors,
        openedAt: DateTime.formatIso(yield* clock.now),
        projectId: artifact.projectId,
        versionId,
      });
    },
  );

  return PageReportService.of({find, save});
}
