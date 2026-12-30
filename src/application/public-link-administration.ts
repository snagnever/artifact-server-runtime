import {Context, DateTime, Effect, Layer} from "effect";

import {
  type ArtifactManagementFailure,
  ArtifactManagementService,
} from "./artifact-management.js";
import {
  type AuthorizationOperations,
  AuthorizationService,
} from "./authorization.js";
import type {ApplicationClock} from "./application-clock.js";
import {ArtifactVisibilityService} from "./artifact-visibility.js";
import {
  ArtifactNotFound,
  type ArtifactRepositoryFailure,
  AuthorizationDenied,
  InvalidPagination,
} from "../core/errors.js";
import type {Principal} from "../core/identity.js";
import {
  type ChangePublicLinkBlock,
  type PublicLinkBlockPage,
  publicLinkBlockSources,
  type PublicLinkUnblock,
} from "../core/public-link-block.js";
import type {
  ArtifactRecord,
  ArtifactState,
  PageCursor,
  ProjectRecord,
  VersionRecord,
} from "../core/model.js";

const maximumPageSize = 100;
const maximumBulkSize = 100;

/** One active public-link artifact with its project and current-version context. */
export interface PublicLinkInventoryItem {
  readonly artifact: ArtifactRecord;
  readonly currentVersion: VersionRecord;
  readonly project: ProjectRecord;
}

/** One bounded cross-project page of active public-link artifacts. */
export interface PublicLinkInventoryPage {
  readonly items: readonly PublicLinkInventoryItem[];
  readonly nextCursor: PageCursor | null;
}

/** One public link of the inventory, and whether it works now. */
export interface ListedPublicLink extends PublicLinkInventoryItem {
  /** False while the owner of the artifact is deactivated. */
  readonly opensPublicly: boolean;
}

/** One page of the inventory for an administrator. */
export interface ListedPublicLinkPage extends PublicLinkInventoryPage {
  readonly items: readonly ListedPublicLink[];
}

/** Values used by the public-link inventory persistence query. */
export interface ListPublicLinks {
  readonly cursor: PageCursor | null;
  readonly limit: number;
}

/** Persistence required by installation-level public-link administration. */
export interface PublicLinkAdministrationRepository {
  /** False when the artifact does not exist. */
  readonly blockPublicLink: (
    command: ChangePublicLinkBlock,
  ) => Effect.Effect<boolean, ArtifactRepositoryFailure>;
  readonly listBlocks: (
    query: ListPublicLinks,
  ) => Effect.Effect<PublicLinkBlockPage, ArtifactRepositoryFailure>;
  readonly unblockPublicLink: (
    command: ChangePublicLinkBlock,
  ) => Effect.Effect<PublicLinkUnblock, ArtifactRepositoryFailure>;
  readonly listPublicLinks: (
    command: ListPublicLinks,
  ) => Effect.Effect<PublicLinkInventoryPage, ArtifactRepositoryFailure>;
}

/** Input for listing active public links across the installation. */
export interface ListPublicLinksCommand extends ListPublicLinks {
  readonly principal: Principal;
}

/** One optimistic visibility command inside a bounded make-private request. */
export interface MakePublicLinkPrivateItem {
  readonly artifactId: string;
  readonly expectedCurrentVersionId: string;
  readonly idempotencyKey: string;
  readonly projectId: string;
}

/** Input for making one bounded selection of public links private. */
export interface MakePublicLinksPrivateCommand {
  /** Also refuse a new public link until an administrator ends the block. */
  readonly block: boolean;
  readonly items: readonly MakePublicLinkPrivateItem[];
  readonly principal: Principal;
}

/** Input for letting one artifact have a public link again. */
export interface UnblockPublicLinkCommand {
  readonly artifactId: string;
  readonly principal: Principal;
  readonly projectId: string;
}

/** Observable result of one item in a bounded make-private request. */
export type MakePublicLinkPrivateResult =
  | {
    readonly item: MakePublicLinkPrivateItem;
    readonly replayed: boolean;
    readonly state: ArtifactState;
    readonly status: "made_private";
  }
  | {
    readonly failure: ArtifactManagementFailure;
    readonly item: MakePublicLinkPrivateItem;
    readonly status: "failed";
  };

/** Expected top-level failures produced by public-link administration. */
export type PublicLinkAdministrationFailure =
  | ArtifactRepositoryFailure
  | AuthorizationDenied
  | InvalidPagination;

interface PublicLinkAdministrationOperations {
  readonly listPublicLinks: (
    command: ListPublicLinksCommand,
  ) => Effect.Effect<ListedPublicLinkPage, PublicLinkAdministrationFailure>;
  readonly makePrivate: (
    command: MakePublicLinksPrivateCommand,
  ) => Effect.Effect<
    readonly MakePublicLinkPrivateResult[],
    PublicLinkAdministrationFailure
  >;
  /** List the artifacts that cannot have a public link. */
  readonly listBlocks: (
    command: ListPublicLinksCommand,
  ) => Effect.Effect<PublicLinkBlockPage, PublicLinkAdministrationFailure>;
  /** End one block. The public link stays closed. */
  readonly unblock: (
    command: UnblockPublicLinkCommand,
  ) => Effect.Effect<void, ArtifactNotFound | PublicLinkAdministrationFailure>;
}

/** Dependencies used to construct public-link administration. */
export interface PublicLinkAdministrationDependencies {
  readonly clock: ApplicationClock;
  readonly repository: PublicLinkAdministrationRepository;
}

/** Installation-administrator inventory and bounded public-link shutdown operations. */
export class PublicLinkAdministrationService extends Context.Service<
  PublicLinkAdministrationService,
  PublicLinkAdministrationOperations
>()("artifact-server/application/PublicLinkAdministrationService") {
  /** Construct public-link administration over the specialized inventory query. */
  static readonly layer = (
    {clock, repository}: PublicLinkAdministrationDependencies,
  ): Layer.Layer<
    PublicLinkAdministrationService,
    never,
    ArtifactManagementService | ArtifactVisibilityService | AuthorizationService
  > =>
    Layer.effect(
      PublicLinkAdministrationService,
      Effect.gen(function*() {
        const artifacts = yield* ArtifactManagementService;
        const authorization = yield* AuthorizationService;
        const visibility = yield* ArtifactVisibilityService;
        return makePublicLinkAdministrationService(
          repository,
          clock,
          artifacts,
          authorization,
          visibility,
        );
      }),
    );
}

function makePublicLinkAdministrationService(
  repository: PublicLinkAdministrationRepository,
  clock: ApplicationClock,
  artifacts: ArtifactManagementService["Service"],
  authorization: AuthorizationOperations,
  visibility: ArtifactVisibilityService["Service"],
): PublicLinkAdministrationOperations {
  const requireBound = Effect.fn(
    "PublicLinkAdministrationService.requireBound",
  )(function*(value: number, label: "bulk request" | "page", maximum: number) {
    if (Number.isSafeInteger(value) && value >= 1 && value <= maximum) return value;
    return yield* new InvalidPagination({
      message: `A public-link ${label} must contain between 1 and ${maximum} records.`,
    });
  });

  const listPublicLinks = Effect.fn(
    "PublicLinkAdministrationService.listPublicLinks",
  )(function*(command: ListPublicLinksCommand) {
    yield* authorization.requireInstallationAdministration(command.principal);
    const limit = yield* requireBound(command.limit, "page", maximumPageSize);
    const page = yield* repository.listPublicLinks({
      cursor: command.cursor,
      limit,
    });
    // Many artifacts have the same owner, so each owner is read one time.
    const byOwner = new Map(page.items.map(({artifact}) =>
      [artifact.ownerPrincipalId, artifact]));
    const opened = new Map(yield* Effect.forEach(
      byOwner,
      ([owner, artifact]) => Effect.map(
        visibility.opensPublicly(artifact),
        (opensPublicly) => [owner, opensPublicly] as const,
      ),
      {concurrency: 4},
    ));
    return {
      ...page,
      items: page.items.map(({artifact, currentVersion, project}) => ({
        artifact,
        currentVersion,
        opensPublicly: opened.get(artifact.ownerPrincipalId) ?? false,
        project,
      })),
    };
  });

  const listBlocks = Effect.fn("PublicLinkAdministrationService.listBlocks")(
    function*(command: ListPublicLinksCommand) {
      yield* authorization.requireInstallationAdministration(command.principal);
      const limit = yield* requireBound(command.limit, "page", maximumPageSize);
      return yield* repository.listBlocks({cursor: command.cursor, limit});
    },
  );

  const changeOf = Effect.fnUntraced(function*(
    {artifactId, principal, projectId}: UnblockPublicLinkCommand,
  ) {
    return {
      artifactId,
      changedAt: DateTime.formatIso(yield* clock.now),
      principalId: principal.id,
      projectId,
      source: publicLinkBlockSources.administrator,
    };
  });

  const unblock = Effect.fn("PublicLinkAdministrationService.unblock")(
    function*(command: UnblockPublicLinkCommand) {
      yield* authorization.requireInstallationAdministration(command.principal);
      const result = yield* repository.unblockPublicLink(yield* changeOf(command));
      if (result === "other_source") {
        yield* new AuthorizationDenied({
          message: "The operator of the service blocked this public link. Only the operator can end the block.",
        });
      }
      if (result === "not_blocked") {
        yield* new ArtifactNotFound({message: "This public link is not blocked."});
      }
    },
  );

  const makePrivate = Effect.fn(
    "PublicLinkAdministrationService.makePrivate",
  )(function*(command: MakePublicLinksPrivateCommand) {
    yield* authorization.requireInstallationAdministration(command.principal);
    yield* requireBound(command.items.length, "bulk request", maximumBulkSize);
    return yield* Effect.forEach(
      command.items,
      (item) =>
        artifacts.makePublicLinkPrivate({
          artifactId: item.artifactId,
          expectedCurrentVersionId: item.expectedCurrentVersionId,
          idempotencyKey: item.idempotencyKey,
          principal: command.principal,
          projectId: item.projectId,
        }).pipe(
          // A person can open the link again between the two changes, so the
          // block closes it too. A repeated command completes a missing block.
          Effect.tap(() => command.block
            ? Effect.flatMap(
              changeOf({...item, principal: command.principal}),
              repository.blockPublicLink,
            )
            : Effect.void),
          Effect.match({
            onFailure: (failure): MakePublicLinkPrivateResult => ({
              failure,
              item,
              status: "failed",
            }),
            onSuccess: (state): MakePublicLinkPrivateResult => ({
              item,
              replayed: state.replayed,
              state,
              status: "made_private",
            }),
          }),
        ),
      {concurrency: 1},
    );
  });

  return PublicLinkAdministrationService.of({
    listBlocks,
    listPublicLinks,
    makePrivate,
    unblock,
  });
}
