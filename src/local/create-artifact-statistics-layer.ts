import {DateTime, Effect} from "effect";

import {
  ArtifactStatisticsService,
  type ArtifactStatisticsStorage,
} from "../application/artifact-statistics.js";
import type {ArtifactStatisticsRepository} from "../core/artifact-statistics.js";
import {
  ArtifactRepositoryFailure,
  IdentityRepositoryFailure,
} from "../core/errors.js";
import type {IdentityRepository} from "../core/identity-ports.js";
import {normalizeMemberEmail} from "../application/installation-access.js";
import type {Clock} from "../core/ports.js";

/** Concrete adapters behind the statistics of artifacts. */
export interface ArtifactStatisticsAdapters {
  readonly bootstrapAdministratorEmail: string;
  readonly clock: Clock;
  readonly identityRepository: Pick<IdentityRepository, "findMember" | "listMembers">;
  readonly installationId: string;
  readonly statistics: ArtifactStatisticsRepository;
}

const stored = <Value>(
  operation: keyof ArtifactStatisticsStorage,
  run: () => Promise<Value>,
) => Effect.tryPromise({
  try: run,
  catch: (cause) => new ArtifactRepositoryFailure({cause, operation}),
});

/** Build the statistics service over the selected persistence adapters. */
export function createArtifactStatisticsLayer(
  {
    bootstrapAdministratorEmail,
    clock,
    identityRepository,
    installationId,
    statistics,
  }: ArtifactStatisticsAdapters,
): ReturnType<typeof ArtifactStatisticsService.layer> {
  return ArtifactStatisticsService.layer({
    clock: {now: Effect.sync(() => DateTime.makeUnsafe(clock.now()))},
    isServerOwner: (memberId) => Effect.tryPromise({
      try: async () => {
        const member = await identityRepository.findMember(installationId, memberId);
        return member?.email === normalizeMemberEmail(bootstrapAdministratorEmail);
      },
      catch: (cause) =>
        new IdentityRepositoryFailure({cause, operation: "findMember"}),
    }),
    listMembers: Effect.tryPromise({
      try: () => identityRepository.listMembers(installationId),
      catch: (cause) =>
        new IdentityRepositoryFailure({cause, operation: "listMembers"}),
    }),
    storage: {
      findStatistics: (artifactId) =>
        stored("findStatistics", () => statistics.findStatistics(artifactId)),
      findViewerActivity: () =>
        stored("findViewerActivity", () => statistics.findViewerActivity()),
      listStatistics: (scope, limit) =>
        stored("listStatistics", () => statistics.listStatistics(scope, limit)),
      listViewers: (artifactId, limit) =>
        stored("listViewers", () => statistics.listViewers(artifactId, limit)),
      recordPublicView: (artifactId) =>
        stored("recordPublicView", () => statistics.recordPublicView(artifactId)),
      recordView: (command) =>
        stored("recordView", () => statistics.recordView(command)),
      setViewerActivity: (command) =>
        stored("setViewerActivity", () => statistics.setViewerActivity(command)),
    },
  });
}
