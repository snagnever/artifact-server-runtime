import { Effect, type ManagedRuntime, Result, type Tracer } from "effect";

import type { AgentDispatchService } from "./agent-dispatch.js";
import type { PublishArtifactService } from "./publish-artifact.js";
import type { StagedUploadService } from "./staged-upload.js";
import type { AuthenticationService } from "./authentication.js";
import type { AuthorizationService } from "./authorization.js";
import type { ContentAccessService } from "./content-access.js";
import type { ArtifactCommentService } from "./artifact-comments.js";
import type { ArtifactManagementService } from "./artifact-management.js";
import type {CommentMentionService} from "./comment-mentions.js";
import type {CommentWatchService} from "./comment-watch.js";
import type {ArtifactTemplateService} from "./artifact-template.js";
import type {ArtifactLibraryService} from "./artifact-library.js";
import type {ArtifactDataService} from "./artifact-data.js";
import type {ArtifactCapabilityService} from "./artifact-capability.js";
import type {ArtifactFileService} from "./artifact-files.js";
import type {PagePresenceService} from "./page-presence.js";
import type {UploadedFileService} from "./uploaded-files.js";
import type {ArtifactPeopleService} from "./artifact-people.js";
import type {ArtifactTextService} from "./artifact-text.js";
import type {PageMessageService} from "./page-messages.js";
import type {PagePublicationService} from "./page-publication.js";
import type {PageQuestionService} from "./page-questions.js";
import type {AiConnectionService} from "./ai-connections.js";
import type {AppearanceService} from "./appearance.js";
import type {DesignSystemService} from "./design-systems.js";
import type {ArtifactStatisticsService} from "./artifact-statistics.js";
import type {GeneratorService} from "./generators.js";
import type {PageReportService} from "./page-reports.js";
import type {ProjectFileService} from "./project-files.js";
import type {ArtifactRuntimeService} from "./artifact-runtime.js";
import type { CompareArtifactService } from "./compare-artifact.js";
import type { InstallationAccessService } from "./installation-access.js";
import type {ProjectAccessService} from "./project-access.js";
import type { InteractiveLoginService } from "./interactive-login.js";
import type { LinkedArtifactService } from "./linked-artifacts.js";
import type {ProjectManagementService} from "./project-management.js";
import type {ProjectGitHistoryService} from "./project-git-history.js";
import type {DeletedDataRemovalService} from "./deleted-data-removal.js";
import type {ExpiredStagingCleanupService} from "./expired-staging-cleanup.js";
import type {GitHistoryAccessService} from "./git-history-access.js";
import type {PublicLinkAdministrationService} from
  "./public-link-administration.js";

/** Application services shared by every Artifact Server entry point. */
export type ApplicationServices =
  | AgentDispatchService
  | ArtifactCapabilityService
  | ArtifactCommentService
  | ArtifactDataService
  | ArtifactLibraryService
  | ArtifactTemplateService
  | CommentMentionService
  | CommentWatchService
  | ArtifactManagementService
  | ArtifactPeopleService
  | PageMessageService
  | PagePublicationService
  | PageQuestionService
  | AiConnectionService
  | AppearanceService
  | DesignSystemService
  | ArtifactStatisticsService
  | GeneratorService
  | PageReportService
  | ProjectFileService
  | PagePresenceService
  | UploadedFileService
  | ArtifactRuntimeService
  | ArtifactFileService
  | ArtifactTextService
  | AuthenticationService
  | AuthorizationService
  | CompareArtifactService
  | ContentAccessService
  | DeletedDataRemovalService
  | ExpiredStagingCleanupService
  | GitHistoryAccessService
  | InstallationAccessService
  | ProjectAccessService
  | InteractiveLoginService
  | LinkedArtifactService
  | PublishArtifactService
  | ProjectManagementService
  | ProjectGitHistoryService
  | PublicLinkAdministrationService
  | StagedUploadService;

/** One reusable runtime for an Artifact Server installation. */
export type ApplicationRuntime = ManagedRuntime.ManagedRuntime<
  ApplicationServices,
  never
>;

/** Run an application effect and rethrow only at the protocol adapter boundary. */
export async function runApplicationEffect<A, E>(
  runtime: ApplicationRuntime,
  effect: Effect.Effect<A, E, ApplicationServices>,
  observation?: ApplicationEffectObservation,
): Promise<A> {
  const observed = observation === undefined
    ? effect
    : effect.pipe(
      Effect.annotateLogs({request_id: observation.requestId}),
      Effect.withSpan(observation.spanName, {
        attributes: {"request.id": observation.requestId},
        ...(observation.parent === undefined
          ? {root: true as const}
          : {parent: observation.parent}),
      }),
    );
  const result = await runtime.runPromise(Effect.result(observed));
  if (Result.isFailure(result)) throw result.failure;
  return result.success;
}

/** Request context attached to a root application Effect span. */
export interface ApplicationEffectObservation {
  readonly parent?: Tracer.AnySpan;
  readonly requestId: string;
  readonly spanName: string;
}
