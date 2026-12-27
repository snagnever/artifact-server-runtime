import {Context, DateTime, Effect, Layer} from "effect";

import {managesArtifactRuntime} from "../core/artifact-runtime.js";
import {
  type ArtifactStatistics,
  type ArtifactStatisticsRepository,
  type ListedArtifactStatistics,
  maximumListedStatistics,
  maximumListedViewers,
} from "../core/artifact-statistics.js";
import type {
  ArtifactNotFound,
  ArtifactRepositoryFailure,
  AuthorizationDenied,
  IdentityRepositoryFailure,
} from "../core/errors.js";
import {
  isInteractiveSessionPrincipal,
  localApiTokenPrincipalId,
  type Principal,
} from "../core/identity.js";
import type {InstallationMember} from "../core/installation-identity.js";
import type {ApplicationClock} from "./application-clock.js";
import type {TemplateCommand} from "./artifact-template.js";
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

/** The caller and the artifact of one operation. */
export type StatisticsCommand = TemplateCommand;

/** Persistence required by the statistics, as effects. */
export type ArtifactStatisticsStorage = {
  readonly [Operation in keyof ArtifactStatisticsRepository]: (
    ...input: Parameters<ArtifactStatisticsRepository[Operation]>
  ) => Effect.Effect<
    Awaited<ReturnType<ArtifactStatisticsRepository[Operation]>>,
    ArtifactRepositoryFailure
  >;
};

/** Dependencies used to construct the operations of the statistics. */
export interface ArtifactStatisticsDependencies {
  readonly clock: ApplicationClock;
  /** Whether the member is the first administrator, who owns a local server. */
  readonly isServerOwner: (
    memberId: string,
  ) => Effect.Effect<boolean, IdentityRepositoryFailure>;
  readonly listMembers: Effect.Effect<
    readonly InstallationMember[],
    IdentityRepositoryFailure
  >;
  readonly storage: ArtifactStatisticsStorage;
}

/** One person who opened the artifact, as its owner sees them. */
export interface NamedViewer {
  readonly lastViewedAt: string;
  /** Null for a person who is not a member now. */
  readonly name: string | null;
}

/** What one person can learn about the use of an artifact. */
export interface VisibleStatistics {
  /** Null if the person does not manage the artifact. */
  readonly statistics: ArtifactStatistics | null;
  /** Whether the owner sees who opened the artifact. */
  readonly viewerActivity: boolean;
  /** Null if the person does not manage the artifact, or the names are off. */
  readonly viewers: readonly NamedViewer[] | null;
}

/** The statistics of the whole installation. */
export interface InstallationStatistics {
  readonly artifacts: readonly ListedArtifactStatistics[];
  /** The list has its largest length, and some artifacts are not in it. */
  readonly incomplete: boolean;
  readonly viewerActivity: boolean;
}

/** Expected failures of the operations of the statistics. */
export type ArtifactStatisticsFailure =
  | ArtifactNotFound
  | AuthorizationDenied
  | IdentityRepositoryFailure
  | ProjectManagementFailure;

interface ArtifactStatisticsOperations {
  /** Read the statistics of one artifact, as far as the caller can see them. */
  readonly find: (
    command: StatisticsCommand,
  ) => Effect.Effect<VisibleStatistics, ArtifactStatisticsFailure>;
  /** Read only the totals. Null if the caller does not manage the artifact. */
  readonly findTotals: (
    command: StatisticsCommand,
  ) => Effect.Effect<ArtifactStatistics | null, ArtifactStatisticsFailure>;
  /** List the used artifacts for an administrator. It names no person. */
  readonly list: (
    principal: Principal,
  ) => Effect.Effect<
    InstallationStatistics,
    ArtifactRepositoryFailure | AuthorizationDenied
  >;
  /** Count one opening through a public link. The caller checks the link. */
  readonly recordPublicView: (
    artifactId: string,
  ) => Effect.Effect<void, ArtifactRepositoryFailure>;
  /** Count one opening in Review, unless the caller is the owner or a program. */
  readonly recordView: (
    command: StatisticsCommand,
  ) => Effect.Effect<void, ArtifactStatisticsFailure>;
  /** Show or hide who opened an artifact, for the whole installation. */
  readonly setViewerActivity: (
    principal: Principal,
    shown: boolean,
  ) => Effect.Effect<void, ArtifactRepositoryFailure | AuthorizationDenied>;
}

/**
 * Counts how often other people open an artifact.
 *
 * The owner and the administrators read the numbers. An administrator can hide
 * the names of the people who opened an artifact. The numbers then stay.
 */
export class ArtifactStatisticsService extends Context.Service<
  ArtifactStatisticsService,
  ArtifactStatisticsOperations
>()("artifact-server/application/ArtifactStatisticsService") {
  /** Construct the operations over deployment-neutral persistence. */
  static readonly layer = (
    dependencies: ArtifactStatisticsDependencies,
  ): Layer.Layer<
    ArtifactStatisticsService,
    never,
    ArtifactVisibilityService | AuthorizationService | ProjectManagementService
  > =>
    Layer.effect(
      ArtifactStatisticsService,
      Effect.gen(function*() {
        return makeArtifactStatisticsService(
          dependencies,
          yield* AuthorizationService,
          yield* ProjectManagementService,
          yield* ArtifactVisibilityService,
        );
      }),
    );
}

function makeArtifactStatisticsService(
  {clock, isServerOwner, listMembers, storage}: ArtifactStatisticsDependencies,
  authorization: AuthorizationOperations,
  projects: ProjectManagementService["Service"],
  visibility: ArtifactVisibilityService["Service"],
): ArtifactStatisticsOperations {
  const {resolveProject} = makeVersionBases(authorization, projects, visibility);

  const requireArtifact = Effect.fn("ArtifactStatisticsService.requireArtifact")(
    function*({artifactId, principal, projectId}: StatisticsCommand) {
      const project = yield* resolveProject(principal, projectId);
      const artifact = yield* visibility.requireArtifact(principal, project.id, artifactId);
      yield* authorization.requireArtifactRead(principal);
      return artifact;
    },
  );

  const findTotals = Effect.fn("ArtifactStatisticsService.findTotals")(
    function*(command: StatisticsCommand) {
      const artifact = yield* requireArtifact(command);
      return managesArtifactRuntime(command.principal, artifact)
        ? yield* storage.findStatistics(artifact.id)
        : null;
    },
  );

  const listNamedViewers = Effect.fnUntraced(function*(artifactId: string) {
    const [viewers, members] = yield* Effect.all([
      storage.listViewers(artifactId, maximumListedViewers),
      listMembers,
    ], {concurrency: "unbounded"});
    const names = new Map(members.map(({displayName, id}) => [id, displayName]));
    return viewers.map(({lastViewedAt, principalId}): NamedViewer => ({
      lastViewedAt,
      name: names.get(principalId) ?? null,
    }));
  });

  const find = Effect.fn("ArtifactStatisticsService.find")(
    function*(command: StatisticsCommand) {
      const statistics = yield* findTotals(command);
      const viewerActivity = yield* storage.findViewerActivity();
      return {
        statistics,
        viewerActivity,
        viewers: statistics !== null && viewerActivity
          ? yield* listNamedViewers(command.artifactId)
          : null,
      };
    },
  );

  const list = Effect.fn("ArtifactStatisticsService.list")(
    function*(principal: Principal) {
      yield* authorization.requireInstallationAdministration(principal);
      const [found, viewerActivity] = yield* Effect.all([
        storage.listStatistics(
          visibility.listingScope(principal),
          maximumListedStatistics + 1,
        ),
        storage.findViewerActivity(),
      ], {concurrency: "unbounded"});
      return {
        artifacts: found.slice(0, maximumListedStatistics),
        incomplete: found.length > maximumListedStatistics,
        viewerActivity,
      };
    },
  );

  const recordView = Effect.fn("ArtifactStatisticsService.recordView")(
    function*(command: StatisticsCommand) {
      const {principal} = command;
      const artifact = yield* requireArtifact(command);
      // An API key and an agent open no page, so only a browser session counts.
      if (
        !isInteractiveSessionPrincipal(principal)
        || artifact.ownerPrincipalId === principal.id
      ) return;
      // The agent of the server's owner published it, so this person is its owner.
      if (
        artifact.ownerPrincipalId === localApiTokenPrincipalId
        && (yield* isServerOwner(principal.id))
      ) return;
      yield* storage.recordView({
        artifactId: artifact.id,
        principalId: principal.id,
        viewedAt: DateTime.formatIso(yield* clock.now),
      });
    },
  );

  const setViewerActivity = Effect.fn("ArtifactStatisticsService.setViewerActivity")(
    function*(principal: Principal, shown: boolean) {
      yield* authorization.requireInstallationAdministration(principal);
      yield* storage.setViewerActivity({
        changedAt: DateTime.formatIso(yield* clock.now),
        principalId: principal.id,
        shown,
      });
    },
  );

  return ArtifactStatisticsService.of({
    find,
    findTotals,
    list,
    recordPublicView: storage.recordPublicView,
    recordView,
    setViewerActivity,
  });
}
