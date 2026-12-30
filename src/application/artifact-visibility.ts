import {Brand, Context, Effect, Layer} from "effect";

import {
  canSeeArtifact,
  type ContentHolder,
  managesAsHolder,
  mayHoldContentSession,
  mayServePublicly,
  restrictedArtifactScope,
  type VisibilityFacts,
} from "../core/artifact-visibility.js";
import {
  ArtifactNotFound,
  type ArtifactRepositoryFailure,
  ContentSessionRequired,
  type IdempotencyConflict,
} from "../core/errors.js";
import {
  isHumanAdministrator,
  type MembershipRole,
  type Principal,
  type PrincipalKind,
} from "../core/identity.js";
import {
  accessSettings,
  type ArtifactRecord,
  type ArtifactVersion,
  type ProjectAccess,
  projectAccessModes,
  type PublishedVersion,
  type VersionRecord,
} from "../core/model.js";
import type {RestrictedArtifactScope} from "../core/ports.js";
import {
  holderMayEnterProject,
  keyMayEnterProject,
  mayEnterProject,
  memberMayEnterProject,
  type ProjectEntry,
  type ProjectPerson,
} from "../core/project-access.js";

/**
 * An artifact record that passed the visibility rule for the principal that
 * asked for it. Only {@link ArtifactVisibilityService} produces one, so a
 * version, binding, or comment read that takes a `VisibleArtifact` cannot be
 * reached without first passing the gate.
 */
export type VisibleArtifact = ArtifactRecord & Brand.Brand<"VisibleArtifact">;

/**
 * Brand a record as visible. Kept private to this module: callers are `admit`,
 * which has just applied canSeeArtifact to the record, and the holder read,
 * which has just applied mayHoldContentSession to it.
 */
const markVisible = Brand.nominal<VisibleArtifact>();

/** A current version whose artifact passed the visibility rule. */
export interface VisiblePublishedVersion extends PublishedVersion {
  readonly artifact: VisibleArtifact;
}

/**
 * The raw artifact reads behind the gate. Composition roots wire these to a
 * repository; no application service receives them directly.
 */
export interface ArtifactVisibilityRepository {
  readonly findArtifact: (
    projectId: string,
    artifactId: string,
  ) => Effect.Effect<ArtifactRecord | null, ArtifactRepositoryFailure>;
  /** Like findArtifact, but also returns a tombstoned artifact. */
  readonly findArtifactForAdministration: (
    projectId: string,
    artifactId: string,
  ) => Effect.Effect<ArtifactRecord | null, ArtifactRepositoryFailure>;
  readonly findCurrentVersion: (
    projectId: string | null,
    artifactId: string,
  ) => Effect.Effect<PublishedVersion | null, ArtifactRepositoryFailure>;
  readonly findIdempotentPublication: (
    projectId: string,
    idempotencyKey: string,
    inputDigest: string,
  ) => Effect.Effect<
    PublishedVersion | null,
    IdempotencyConflict | ArtifactRepositoryFailure
  >;
  readonly findProjectEntry: (
    projectId: string,
    principalId: string | null,
  ) => Effect.Effect<ProjectEntry | null, ArtifactRepositoryFailure>;
  readonly findVersionRecord: (
    projectId: string,
    artifactId: string,
    versionId: string,
  ) => Effect.Effect<ArtifactVersion | null, ArtifactRepositoryFailure>;
  readonly listArtifactVersions: (
    projectId: string,
    artifactId: string,
  ) => Effect.Effect<readonly VersionRecord[], ArtifactRepositoryFailure>;
  readonly listProjectPeople: (
    projectId: string,
  ) => Effect.Effect<readonly ProjectPerson[], ArtifactRepositoryFailure>;
}

/** The facts of an artifact that decide if an issued session still reads it. */
export interface HeldArtifact extends VisibilityFacts {
  readonly projectAccess: ProjectAccess;
  readonly projectId: string;
}

/** A member of the installation, as the rule of a project sees them. */
export interface ProjectVisitor {
  readonly id: string;
  readonly role: MembershipRole;
}

/** The member directory facts the gate needs about a content-session holder. */
export interface ArtifactViewerDirectory {
  readonly findMembership: (
    principalId: string,
  ) => Effect.Effect<ContentHolder["membership"], ArtifactRepositoryFailure>;
}

/** Dependencies used to construct the visibility gate. */
export interface ArtifactVisibilityDependencies {
  readonly directory: ArtifactViewerDirectory;
  readonly repository: ArtifactVisibilityRepository;
}

/** One visible artifact together with one of its saved versions, if present. */
export interface VisibleArtifactVersion {
  readonly artifact: VisibleArtifact;
  /** Null when the version does not exist on this artifact. */
  readonly saved: ArtifactVersion | null;
}

/** One visible artifact together with every saved version. */
export interface VisibleArtifactVersions {
  readonly artifact: VisibleArtifact;
  readonly versions: readonly VersionRecord[];
}

type GateFailure = ArtifactNotFound | ArtifactRepositoryFailure;

interface ArtifactVisibilityOperations {
  /**
   * Authorize one read of bytes through a content session, preview lease, or
   * live session that was issued earlier. Fails exactly like a missing session.
   */
  readonly requireContentHolder: (
    holderPrincipalId: string,
    artifact: HeldArtifact,
  ) => Effect.Effect<void, ContentSessionRequired | ArtifactRepositoryFailure>;
  /**
   * Report whether the holder of an issued content session is the owner of the
   * artifact or an administrator now.
   */
  readonly isManagingHolder: (
    holderPrincipalId: string,
    artifact: Pick<VisibilityFacts, "ownerPrincipalId">,
  ) => Effect.Effect<boolean, ArtifactRepositoryFailure>;
  /**
   * Read the current version of an artifact for the holder of an issued live
   * session. A holder who may no longer read it gets ContentSessionRequired.
   */
  readonly requireCurrentVersionForHolder: (
    holderPrincipalId: string,
    projectId: string,
    artifactId: string,
  ) => Effect.Effect<
    VisiblePublishedVersion,
    ArtifactNotFound | ContentSessionRequired | ArtifactRepositoryFailure
  >;
  /** Read one live artifact the principal may see. */
  readonly requireArtifact: (
    principal: Principal,
    projectId: string,
    artifactId: string,
  ) => Effect.Effect<VisibleArtifact, GateFailure>;
  /** Read one live or tombstoned artifact the principal may see. */
  readonly requireArtifactIncludingDeleted: (
    principal: Principal,
    projectId: string,
    artifactId: string,
  ) => Effect.Effect<VisibleArtifact, GateFailure>;
  /**
   * Read the current version of one artifact the principal may see. Without a
   * project, the ID alone finds the artifact.
   */
  readonly requireCurrentVersion: (
    principal: Principal,
    projectId: string | null,
    artifactId: string,
  ) => Effect.Effect<VisiblePublishedVersion, GateFailure>;
  /**
   * Read the current version of an artifact by id alone for an anonymous
   * public-link request. Anything but a working public link answers that a content
   * session is required, the same for restricted and account-required.
   */
  readonly requirePublicArtifact: (
    artifactId: string,
  ) => Effect.Effect<
    PublishedVersion,
    ArtifactNotFound | ContentSessionRequired | ArtifactRepositoryFailure
  >;
  /**
   * Report whether the public link of an artifact works. The public links of a
   * deactivated owner do not, until the person returns or the owner changes.
   */
  readonly opensPublicly: (
    artifact: VisibilityFacts,
  ) => Effect.Effect<boolean, ArtifactRepositoryFailure>;
  /** Read one artifact the principal may see and one of its saved versions. */
  readonly findVersion: (
    principal: Principal,
    projectId: string,
    artifactId: string,
    versionId: string,
  ) => Effect.Effect<VisibleArtifactVersion, GateFailure>;
  /**
   * Read the publication an idempotency key already produced. The replay is
   * returned only while its artifact is still visible to the principal.
   */
  readonly findReplayedPublication: (
    principal: Principal,
    projectId: string,
    idempotencyKey: string,
    inputDigest: string,
  ) => Effect.Effect<
    VisiblePublishedVersion | null,
    GateFailure | IdempotencyConflict
  >;
  /** Read one saved version of an artifact that already passed the gate. */
  readonly findVersionOf: (
    artifact: VisibleArtifact,
    versionId: string,
  ) => Effect.Effect<ArtifactVersion | null, ArtifactRepositoryFailure>;
  /** Read one artifact the principal may see and every saved version. */
  readonly listVersions: (
    principal: Principal,
    projectId: string,
    artifactId: string,
  ) => Effect.Effect<VisibleArtifactVersions, GateFailure>;
  /** Report whether the holder of an issued upload grant may enter a project now. */
  readonly mayHolderEnterProject: (
    holderPrincipalId: string,
    projectId: string,
  ) => Effect.Effect<boolean, ArtifactRepositoryFailure>;
  /** Report whether a key, such as the key of an agent, may enter a project. */
  readonly mayKeyEnterProject: (
    key: {readonly principalId: string; readonly principalKind: PrincipalKind},
    projectId: string,
  ) => Effect.Effect<boolean, ArtifactRepositoryFailure>;
  /** Report whether a principal may enter a project. */
  readonly mayEnterProject: (
    principal: Principal,
    projectId: string,
  ) => Effect.Effect<boolean, ArtifactRepositoryFailure>;
  /** Read which active members may enter a project. */
  readonly projectVisitors: (
    projectId: string,
  ) => Effect.Effect<(member: ProjectVisitor) => boolean, ArtifactRepositoryFailure>;
  /**
   * The restricted artifacts and the closed projects that a listing or search
   * may return to the principal.
   */
  readonly listingScope: (principal: Principal) => RestrictedArtifactScope;
}

/**
 * The one application-layer gate every artifact read passes through.
 *
 * Application services do not receive raw artifact reads. They ask this gate,
 * with the requesting principal, and get either a {@link VisibleArtifact} or
 * the same `ArtifactNotFound` an unknown id produces. A read path that has not
 * been taught about restricted artifacts therefore cannot obtain one: there is
 * no other way to reach artifact records, versions, or anything keyed by them.
 */
export class ArtifactVisibilityService extends Context.Service<
  ArtifactVisibilityService,
  ArtifactVisibilityOperations
>()("artifact-server/application/ArtifactVisibilityService") {
  /** Construct the gate over deployment-neutral persistence. */
  static readonly layer = (
    dependencies: ArtifactVisibilityDependencies,
  ): Layer.Layer<ArtifactVisibilityService> =>
    Layer.succeed(
      ArtifactVisibilityService,
      makeArtifactVisibilityService(dependencies),
    );
}

function notFound(): ArtifactNotFound {
  return new ArtifactNotFound({message: "The artifact does not exist."});
}

function sessionRequired(): ContentSessionRequired {
  return new ContentSessionRequired({
    message: "This artifact version requires an authorized content session.",
  });
}

function makeArtifactVisibilityService(
  dependencies: ArtifactVisibilityDependencies,
): ArtifactVisibilityOperations {
  const {repository} = dependencies;

  const entersProject = Effect.fnUntraced(function*(
    principal: Principal,
    projectId: string,
  ) {
    if (isHumanAdministrator(principal)) return true;
    const entry = yield* repository.findProjectEntry(projectId, principal.id);
    return entry !== null && mayEnterProject(principal, entry);
  });

  const admit = Effect.fnUntraced(function*(
    principal: Principal,
    artifact: ArtifactRecord | null,
    entered: boolean,
  ): Effect.fn.Return<VisibleArtifact, ArtifactNotFound> {
    if (artifact === null || !entered || !canSeeArtifact(principal, artifact)) {
      // Hidden and missing answer the same, so nothing reveals existence.
      return yield* notFound();
    }
    return markVisible(artifact);
  });

  const requireArtifact = Effect.fn("ArtifactVisibilityService.requireArtifact")(
    function*(principal: Principal, projectId: string, artifactId: string) {
      const [artifact, entered] = yield* Effect.all([
        repository.findArtifact(projectId, artifactId),
        entersProject(principal, projectId),
      ], {concurrency: 2});
      return yield* admit(principal, artifact, entered);
    },
  );

  const requireArtifactIncludingDeleted = Effect.fn(
    "ArtifactVisibilityService.requireArtifactIncludingDeleted",
  )(function*(principal: Principal, projectId: string, artifactId: string) {
    const [artifact, entered] = yield* Effect.all([
      repository.findArtifactForAdministration(projectId, artifactId),
      entersProject(principal, projectId),
    ], {concurrency: 2});
    return yield* admit(principal, artifact, entered);
  });

  const requireCurrentVersion = Effect.fn(
    "ArtifactVisibilityService.requireCurrentVersion",
  )(function*(principal: Principal, projectId: string | null, artifactId: string) {
    const current = yield* repository.findCurrentVersion(projectId, artifactId);
    if (current === null) return yield* notFound();
    const artifact = yield* admit(
      principal,
      current.artifact,
      yield* entersProject(principal, current.artifact.projectId),
    );
    return {...current, artifact};
  });

  const opensPublicly = Effect.fn("ArtifactVisibilityService.opensPublicly")(
    function*({accessSetting, ownerPrincipalId}: VisibilityFacts) {
      if (accessSetting !== accessSettings.publicLink) return false;
      return ownerPrincipalId === null ||
        mayServePublicly(yield* dependencies.directory.findMembership(ownerPrincipalId));
    },
  );

  const requirePublicArtifact = Effect.fn(
    "ArtifactVisibilityService.requirePublicArtifact",
  )(function*(artifactId: string) {
    const current = yield* repository.findCurrentVersion(null, artifactId);
    if (current === null) return yield* notFound();
    yield* Effect.annotateCurrentSpan({
      "artifact.project.id": current.artifact.projectId,
    });
    if (!(yield* opensPublicly(current.artifact))) {
      return yield* sessionRequired();
    }
    return current;
  });

  const findVersion = Effect.fn("ArtifactVisibilityService.findVersion")(
    function*(
      principal: Principal,
      projectId: string,
      artifactId: string,
      versionId: string,
    ) {
      // The reads are independent, so they share one round trip; the version
      // is discarded unless the artifact passes the rule.
      const [artifact, saved, entered] = yield* Effect.all([
        repository.findArtifact(projectId, artifactId),
        repository.findVersionRecord(projectId, artifactId, versionId),
        entersProject(principal, projectId),
      ], {concurrency: 3});
      return {artifact: yield* admit(principal, artifact, entered), saved};
    },
  );

  const findReplayedPublication = Effect.fn(
    "ArtifactVisibilityService.findReplayedPublication",
  )(function*(
    principal: Principal,
    projectId: string,
    idempotencyKey: string,
    inputDigest: string,
  ) {
    const replayed = yield* repository.findIdempotentPublication(
      projectId,
      idempotencyKey,
      inputDigest,
    );
    if (replayed === null) return null;
    const entered = yield* entersProject(principal, projectId);
    return {
      ...replayed,
      artifact: yield* admit(principal, replayed.artifact, entered),
    };
  });

  const findVersionOf = (artifact: VisibleArtifact, versionId: string) =>
    repository.findVersionRecord(artifact.projectId, artifact.id, versionId);

  const listVersions = Effect.fn("ArtifactVisibilityService.listVersions")(
    function*(principal: Principal, projectId: string, artifactId: string) {
      const [artifact, versions, entered] = yield* Effect.all([
        repository.findArtifact(projectId, artifactId),
        repository.listArtifactVersions(projectId, artifactId),
        entersProject(principal, projectId),
      ], {concurrency: 3});
      return {artifact: yield* admit(principal, artifact, entered), versions};
    },
  );

  const requireContentHolder = Effect.fn(
    "ArtifactVisibilityService.requireContentHolder",
  )(function*(
    holderPrincipalId: string,
    artifact: HeldArtifact,
  ): Effect.fn.Return<void, ContentSessionRequired | ArtifactRepositoryFailure> {
    const {accessSetting, projectAccess, projectId} = artifact;
    // Only a restricted artifact and a closed project depend on the holder.
    if (
      accessSetting !== accessSettings.restricted &&
      projectAccess === projectAccessModes.open
    ) return;
    const [membership, entry] = yield* Effect.all([
      dependencies.directory.findMembership(holderPrincipalId),
      projectAccess === projectAccessModes.open
        ? Effect.succeed({access: projectAccess, listed: false})
        : repository.findProjectEntry(projectId, holderPrincipalId),
    ], {concurrency: 2});
    const holder = {membership, principalId: holderPrincipalId};
    if (
      entry === null || !holderMayEnterProject(holder, entry) ||
      !mayHoldContentSession(holder, artifact)
    ) {
      yield* Effect.fail(sessionRequired());
    }
  });

  const mayHolderEnterProject = Effect.fn(
    "ArtifactVisibilityService.mayHolderEnterProject",
  )(function*(principalId: string, projectId: string) {
    const [membership, entry] = yield* Effect.all([
      dependencies.directory.findMembership(principalId),
      repository.findProjectEntry(projectId, principalId),
    ], {concurrency: 2});
    return entry !== null && holderMayEnterProject({membership, principalId}, entry);
  });

  const mayKeyEnterProject = Effect.fn(
    "ArtifactVisibilityService.mayKeyEnterProject",
  )(function*(
    {principalId, principalKind}: {
      readonly principalId: string;
      readonly principalKind: PrincipalKind;
    },
    projectId: string,
  ) {
    const entry = yield* repository.findProjectEntry(projectId, principalId);
    return entry !== null && keyMayEnterProject(principalKind, entry);
  });

  const projectVisitors = Effect.fn("ArtifactVisibilityService.projectVisitors")(
    function*(projectId: string) {
      const [entry, people] = yield* Effect.all([
        repository.findProjectEntry(projectId, null),
        repository.listProjectPeople(projectId),
      ], {concurrency: 2});
      const listed = new Set(people.map(({principalId}) => principalId));
      return ({id, role}: ProjectVisitor) => entry !== null &&
        memberMayEnterProject(role, {access: entry.access, listed: listed.has(id)});
    },
  );

  const isManagingHolder = Effect.fn(
    "ArtifactVisibilityService.isManagingHolder",
  )(function*(
    principalId: string,
    artifact: Pick<VisibilityFacts, "ownerPrincipalId">,
  ) {
    const membership = yield* dependencies.directory.findMembership(principalId);
    return managesAsHolder({membership, principalId}, artifact);
  });

  const requireCurrentVersionForHolder = Effect.fn(
    "ArtifactVisibilityService.requireCurrentVersionForHolder",
  )(function*(holderPrincipalId: string, projectId: string, artifactId: string) {
    const current = yield* repository.findCurrentVersion(projectId, artifactId);
    if (current === null) return yield* notFound();
    const entry = yield* repository.findProjectEntry(projectId, null);
    if (entry === null) return yield* notFound();
    yield* requireContentHolder(holderPrincipalId, {
      ...current.artifact,
      projectAccess: entry.access,
    });
    return {...current, artifact: markVisible(current.artifact)};
  });

  return ArtifactVisibilityService.of({
    findReplayedPublication,
    findVersion,
    findVersionOf,
    isManagingHolder,
    listVersions,
    listingScope: restrictedArtifactScope,
    mayEnterProject: entersProject,
    mayHolderEnterProject,
    mayKeyEnterProject,
    opensPublicly,
    projectVisitors,
    requireArtifact,
    requireArtifactIncludingDeleted,
    requireContentHolder,
    requireCurrentVersion,
    requireCurrentVersionForHolder,
    requirePublicArtifact,
  });
}
