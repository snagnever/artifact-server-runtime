import {
  Context,
  DateTime,
  Effect,
  Layer,
  Redacted,
} from "effect";

import {
  type ArtifactNotFound,
  type ArtifactRepositoryFailure,
  type AuthorizationDenied,
  ContentBootstrapRejected,
  ContentSessionRequired,
  VersionNotFound,
} from "../core/errors.js";
import type { Principal } from "../core/identity.js";
import {
  type ContentBootstrapRecord,
  type ContentSessionRecord,
  type PublishedVersion,
  type VersionContent,
} from "../core/model.js";
import {
  type ArtifactRuntime,
  declaredCapabilities,
  type RuntimeCapabilityName,
  runtimeReadLevels,
} from "../core/artifact-runtime.js";
import type {
  CreateContentBootstrap,
  CreatePreviewLease,
  ExchangeContentBootstrap,
} from "../core/ports.js";
import {
  type AuthorizationOperations,
  AuthorizationService,
} from "./authorization.js";
import type { ApplicationClock } from "./application-clock.js";
import {
  type ProjectManagementFailure,
  ProjectManagementService,
} from "./project-management.js";
import {ArtifactVisibilityService} from "./artifact-visibility.js";
import {needsSignIn, publicViewerCapabilities} from "./runtime-declaration.js";

const bootstrapLifetimeMilliseconds = 2 * 60 * 1_000;
const contentSessionLifetimeMilliseconds = 15 * 60 * 1_000;
/** Distinguishes short-lived Review leases from immutable content tokens. */
export const previewLeaseTokenPrefix = "review-";

/** The exact form of a lease token, which is one lowercase DNS label. */
export const previewLeaseTokenPattern = /^review-[a-f0-9]{56}$/u;

/** Return whether a content-host token represents a Review preview lease. */
export function isPreviewLeaseToken(token: string): boolean {
  return token.startsWith(previewLeaseTokenPrefix);
}

/** Secret material generated for private-content authorization. */
export interface IssuedContentSecret {
  readonly digest: string;
  readonly token: Redacted.Redacted;
}

/** Secret operations required by private-content authorization. */
export interface ContentSecretProvider {
  readonly digest: (token: Redacted.Redacted) => string;
  readonly issue: () => IssuedContentSecret;
}

/**
 * Repository capabilities required by content access policy. Artifact and
 * version reads come from {@link ArtifactVisibilityService}; the content-token
 * lookups here are authorized against the session holder on every read.
 */
export interface ContentAccessRepository {
  readonly createContentBootstrap: (
    command: CreateContentBootstrap,
  ) => Effect.Effect<ContentBootstrapRecord, ArtifactRepositoryFailure>;
  readonly exchangeContentBootstrap: (
    command: ExchangeContentBootstrap,
  ) => Effect.Effect<ContentSessionRecord | null, ArtifactRepositoryFailure>;
  readonly findContentSession: (
    tokenDigest: string,
    contentToken: string,
    requestTime: string,
  ) => Effect.Effect<ContentSessionRecord | null, ArtifactRepositoryFailure>;
  readonly createPreviewLease: (
    command: CreatePreviewLease,
  ) => Effect.Effect<ContentSessionRecord, ArtifactRepositoryFailure>;
  readonly findPreviewLease: (
    tokenDigest: string,
    requestTime: string,
  ) => Effect.Effect<ContentSessionRecord | null, ArtifactRepositoryFailure>;
  readonly findRuntime: (
    projectId: string,
    artifactId: string,
  ) => Effect.Effect<ArtifactRuntime, ArtifactRepositoryFailure>;
  readonly findVersionContent: (
    contentToken: string,
    path: string,
    fallback: VersionContentFallback,
  ) => Effect.Effect<VersionContent | null, ArtifactRepositoryFailure>;
}

/** One file that a Review lease delivers. */
export interface PreviewContent extends VersionContent {
  /** Whether the artifact has a runtime declaration, so pages can use data. */
  readonly declaresRuntime: boolean;
}

/** One file of a version that the reader can get. */
export interface AuthorizedVersionContent extends VersionContent {
  /** Whether the public link gives the file to each person. */
  readonly opensPublicly: boolean;
}

/** Input for authorizing the uploaded files of the artifact of one content host. */
export type AuthorizeFileHostCommand =
  | {
    readonly contentToken: string;
    readonly kind: "version";
    readonly sessionToken: Redacted.Redacted | null;
  }
  | {readonly kind: "lease"; readonly token: Redacted.Redacted};

/** The artifact whose uploaded files one content host can deliver. */
export interface FileHost {
  readonly artifactId: string;
  /** Null for a person who only has the public link. */
  readonly holderPrincipalId: string | null;
  readonly ownerPrincipalId: string | null;
  readonly projectId: string;
}

/** The current version that a public link opens. */
export interface PublicArtifact extends PublishedVersion {
  /** The declared capabilities that work without an account. */
  readonly capabilities: readonly RuntimeCapabilityName[];
  /** Whether a part of the page works only in Review, after a sign-in. */
  readonly needsSignIn: boolean;
  /**
   * Whether the declaration has a public collection. A person without an
   * account then uses the public viewer, which gives the page its documents.
   */
  readonly sharesDocuments: boolean;
}

/** The only repository-level fallback allowed for one content lookup. */
export type VersionContentFallback = "entry" | "none";

/** Dependencies used to construct private and public content access. */
export interface ContentAccessDependencies {
  readonly clock: ApplicationClock;
  readonly repository: ContentAccessRepository;
  readonly secrets: ContentSecretProvider;
}

/** Successful one-time bootstrap issuance for one current immutable version. */
export interface IssuedContentBootstrap {
  readonly contentToken: string;
  readonly expiresAt: string;
  readonly token: Redacted.Redacted;
  readonly versionId: string;
}

/** Successful exchange for one host-only browser content session. */
export interface IssuedContentSession {
  readonly expiresAt: string;
  readonly token: Redacted.Redacted;
}

/** One short-lived content-host lease for embedded exact-version Review. */
export interface IssuedPreviewLease {
  readonly expiresAt: string;
  readonly token: Redacted.Redacted;
  readonly versionId: string;
}

/** Input for issuing one private-content bootstrap. */
export interface IssueContentBootstrapCommand {
  readonly artifactId: string;
  readonly principal: Principal;
  readonly projectId: string | null;
  readonly target:
    | {readonly kind: "current"}
    | {readonly kind: "version"; readonly versionId: string};
}

/** Input for exchanging a one-time bootstrap on its bound content host. */
export interface ExchangeContentBootstrapCommand {
  readonly contentToken: string;
  readonly token: Redacted.Redacted;
}

/** Input for authorizing one immutable-version file read. */
export interface AuthorizeVersionContentCommand {
  readonly contentToken: string;
  readonly fallback: VersionContentFallback;
  readonly path: string;
  readonly sessionToken: Redacted.Redacted | null;
}

/** Input for issuing one embedded Review lease for an exact saved version. */
export interface IssuePreviewLeaseCommand {
  readonly artifactId: string;
  readonly principal: Principal;
  readonly projectId: string | null;
  readonly versionId: string;
}

/** Input for authorizing one manifest path through a Review lease hostname. */
export interface AuthorizePreviewContentCommand {
  readonly fallback: VersionContentFallback;
  readonly path: string;
  readonly token: Redacted.Redacted;
}

/** Input for the artifact link, which names no project. */
export interface ResolveMemberArtifactCommand {
  readonly artifactId: string;
  readonly principal: Principal;
}

/** Expected failures from private and public content access. */
export type ContentAccessFailure =
  | ArtifactNotFound
  | AuthorizationDenied
  | ContentBootstrapRejected
  | ContentSessionRequired
  | VersionNotFound
  | ArtifactRepositoryFailure
  | ProjectManagementFailure;

interface ContentAccessOperations {
  /** Name the artifact of a content host, for a caller who can read it. */
  readonly authorizeFileHost: (
    command: AuthorizeFileHostCommand,
  ) => Effect.Effect<FileHost | null, ContentAccessFailure>;
  readonly authorizePreviewContent: (
    command: AuthorizePreviewContentCommand,
  ) => Effect.Effect<PreviewContent | null, ContentAccessFailure>;
  readonly authorizeVersionContent: (
    command: AuthorizeVersionContentCommand,
  ) => Effect.Effect<AuthorizedVersionContent | null, ContentAccessFailure>;
  readonly exchangeContentBootstrap: (
    command: ExchangeContentBootstrapCommand,
  ) => Effect.Effect<IssuedContentSession, ContentAccessFailure>;
  readonly issueContentBootstrap: (
    command: IssueContentBootstrapCommand,
  ) => Effect.Effect<IssuedContentBootstrap, ContentAccessFailure>;
  readonly issuePreviewLease: (
    command: IssuePreviewLeaseCommand,
  ) => Effect.Effect<IssuedPreviewLease, ContentAccessFailure>;
  /** Read the current version of an artifact that the person can open. */
  readonly resolveMemberArtifact: (
    command: ResolveMemberArtifactCommand,
  ) => Effect.Effect<PublishedVersion, ContentAccessFailure>;
  readonly resolvePublicArtifact: (
    artifactId: string,
  ) => Effect.Effect<PublicArtifact, ContentAccessFailure>;
}

/** Owns public-link and private version-scoped browser authorization. */
export class ContentAccessService extends Context.Service<
  ContentAccessService,
  ContentAccessOperations
>()("artifact-server/application/ContentAccessService") {
  /** Construct content access from deployment-neutral storage and secret ports. */
  static readonly layer = (
    dependencies: ContentAccessDependencies,
  ): Layer.Layer<
    ContentAccessService,
    never,
    ArtifactVisibilityService | AuthorizationService | ProjectManagementService
  > =>
    Layer.effect(
      ContentAccessService,
      Effect.gen(function*() {
        const authorization = yield* AuthorizationService;
        const projects = yield* ProjectManagementService;
        const visibility = yield* ArtifactVisibilityService;
        return makeContentAccessService(
          dependencies,
          authorization,
          projects,
          visibility,
        );
      }),
    );
}

function makeContentAccessService(
  dependencies: ContentAccessDependencies,
  authorization: AuthorizationOperations,
  projects: ProjectManagementService["Service"],
  visibility: ArtifactVisibilityService["Service"],
): ContentAccessOperations {
  const resolveAuthorizedTarget = Effect.fn(
    "ContentAccessService.resolveAuthorizedTarget",
  )(function*(command: IssueContentBootstrapCommand) {
    const project = command.projectId === null
      ? yield* projects.resolveActiveProject({
        principal: command.principal,
        projectId: null,
      })
      : yield* projects.getProject({
        principal: command.principal,
        projectId: command.projectId,
      });
    const current = yield* visibility.requireCurrentVersion(
      command.principal,
      project.id,
      command.artifactId,
    );
    yield* authorization.requireContentSession(
      command.principal,
      current.artifact,
    );
    const target = command.target.kind === "current"
      ? current.version
      : (yield* visibility.findVersionOf(
        current.artifact,
        command.target.versionId,
      ))?.version;
    if (target === undefined) {
      return yield* Effect.fail(
        new VersionNotFound({message: "The saved version does not exist on this artifact."}),
      );
    }
    return {artifact: current.artifact, project, target};
  });

  const issueContentBootstrap = Effect.fn(
    "ContentAccessService.issueContentBootstrap",
  )(function*(command: IssueContentBootstrapCommand) {
    const {artifact, project, target} = yield* resolveAuthorizedTarget(command);

    const now = yield* dependencies.clock.now;
    const secret = dependencies.secrets.issue();
    const expiresAt = DateTime.formatIso(
      DateTime.addDuration(now, bootstrapLifetimeMilliseconds),
    );
    yield* dependencies.repository.createContentBootstrap({
      artifactId: artifact.id,
      contentToken: target.contentToken,
      createdAt: DateTime.formatIso(now),
      expiresAt,
      principalId: command.principal.id,
      projectId: project.id,
      tokenDigest: secret.digest,
      versionId: target.id,
    });
    return {
      contentToken: target.contentToken,
      expiresAt,
      token: secret.token,
      versionId: target.id,
    };
  });

  const issuePreviewLease = Effect.fn(
    "ContentAccessService.issuePreviewLease",
  )(function*(command: IssuePreviewLeaseCommand) {
    const {artifact, project, target} = yield* resolveAuthorizedTarget({
      artifactId: command.artifactId,
      principal: command.principal,
      projectId: command.projectId,
      target: {kind: "version", versionId: command.versionId},
    });
    const now = yield* dependencies.clock.now;
    const issued = dependencies.secrets.issue();
    // A DNS label may contain at most 63 characters. The provider digest is
    // uniform lowercase hexadecimal, so 56 characters plus the `review-`
    // discriminator gives the lease 224 bits of entropy and a valid label on
    // every deployment without case-folding secret material in DNS.
    const token = Redacted.make(
      `${previewLeaseTokenPrefix}${issued.digest.slice(0, 56)}`,
      {label: "preview-lease-token"},
    );
    const expiresAt = DateTime.formatIso(
      DateTime.addDuration(now, contentSessionLifetimeMilliseconds),
    );
    yield* dependencies.repository.createPreviewLease({
      artifactId: artifact.id,
      contentToken: target.contentToken,
      createdAt: DateTime.formatIso(now),
      expiresAt,
      principalId: command.principal.id,
      projectId: project.id,
      tokenDigest: dependencies.secrets.digest(token),
      versionId: target.id,
    });
    return {expiresAt, token, versionId: target.id};
  });

  const exchangeContentBootstrap = Effect.fn(
    "ContentAccessService.exchangeContentBootstrap",
  )(function*(command: ExchangeContentBootstrapCommand) {
    const now = yield* dependencies.clock.now;
    const sessionSecret = dependencies.secrets.issue();
    const sessionExpiresAt = DateTime.formatIso(
      DateTime.addDuration(now, contentSessionLifetimeMilliseconds),
    );
    const session = yield* dependencies.repository.exchangeContentBootstrap({
      bootstrapTokenDigest: dependencies.secrets.digest(command.token),
      contentToken: command.contentToken,
      exchangedAt: DateTime.formatIso(now),
      session: {
        createdAt: DateTime.formatIso(now),
        expiresAt: sessionExpiresAt,
        tokenDigest: sessionSecret.digest,
      },
    });
    if (session === null) {
      return yield* Effect.fail(new ContentBootstrapRejected({
        message: "The private-content bootstrap is invalid or no longer available.",
      }));
    }
    return {expiresAt: session.expiresAt, token: sessionSecret.token};
  });

  /** Admit one read of a version, and name the person who reads it. */
  const admitVersionRead = Effect.fn("ContentAccessService.admitVersionRead")(
    function*(command: AuthorizeVersionContentCommand) {
      const content = yield* dependencies.repository.findVersionContent(
        command.contentToken,
        command.path,
        command.fallback,
      );
      if (content === null) return null;
      yield* Effect.annotateCurrentSpan({"artifact.project.id": content.projectId});
      if (content.isCurrent && (yield* visibility.opensPublicly(content))) {
        return {content, holderPrincipalId: null};
      }
      if (command.sessionToken === null) {
        return yield* sessionRequired();
      }
      const now = DateTime.formatIso(yield* dependencies.clock.now);
      const session = yield* dependencies.repository.findContentSession(
        dependencies.secrets.digest(command.sessionToken),
        command.contentToken,
        now,
      );
      if (session === null) return yield* sessionRequired();
      // A session outlives the request that issued it; re-check the holder.
      yield* visibility.requireContentHolder(session.principalId, content);
      return {content, holderPrincipalId: session.principalId};
    },
  );

  const authorizeVersionContent = Effect.fn(
    "ContentAccessService.authorizeVersionContent",
  )(function*(command: AuthorizeVersionContentCommand) {
    const admitted = yield* admitVersionRead(command);
    // Only the public link admits a reader without a holder.
    return admitted === null
      ? null
      : {...admitted.content, opensPublicly: admitted.holderPrincipalId === null};
  });

  /** Admit one read through a Review lease, and name the person who reads. */
  const admitLeaseRead = Effect.fn("ContentAccessService.admitLeaseRead")(
    function*(command: AuthorizePreviewContentCommand) {
      const now = DateTime.formatIso(yield* dependencies.clock.now);
      const lease = yield* dependencies.repository.findPreviewLease(
        dependencies.secrets.digest(command.token),
        now,
      );
      if (lease === null) return yield* sessionRequired();
      const content = yield* dependencies.repository.findVersionContent(
        lease.contentToken,
        command.path,
        command.fallback,
      );
      if (content === null) return null;
      if (
        content.projectId !== lease.projectId
        || content.artifactId !== lease.artifactId
        || content.versionId !== lease.versionId
      ) return yield* sessionRequired();
      // An agent can set the declaration after Review opened the lease, so each
      // read checks it again.
      const [runtime] = yield* Effect.all([
        dependencies.repository.findRuntime(content.projectId, content.artifactId),
        visibility.requireContentHolder(lease.principalId, content),
      ], {concurrency: "unbounded"});
      yield* Effect.annotateCurrentSpan({"artifact.project.id": content.projectId});
      return {
        content: {...content, declaresRuntime: runtime.declaration !== null},
        holderPrincipalId: lease.principalId,
      };
    },
  );

  const authorizePreviewContent = Effect.fn(
    "ContentAccessService.authorizePreviewContent",
  )(function*(command: AuthorizePreviewContentCommand) {
    return (yield* admitLeaseRead(command))?.content ?? null;
  });

  const authorizeFileHost = Effect.fn("ContentAccessService.authorizeFileHost")(
    function*(command: AuthorizeFileHostCommand) {
      // Each version has an entry file, so the entry stands for the version.
      const entry = {fallback: "entry", path: ""} as const;
      const admitted = command.kind === "lease"
        ? yield* admitLeaseRead({...entry, token: command.token})
        : yield* admitVersionRead({...entry, ...command});
      if (admitted === null) return null;
      const {content, holderPrincipalId} = admitted;
      const host: FileHost = {
        artifactId: content.artifactId,
        holderPrincipalId,
        ownerPrincipalId: content.ownerPrincipalId,
        projectId: content.projectId,
      };
      return host;
    },
  );

  const resolveMemberArtifact = Effect.fn(
    "ContentAccessService.resolveMemberArtifact",
  )(function*({artifactId, principal}: ResolveMemberArtifactCommand) {
    const current = yield* visibility.requireCurrentVersion(
      principal,
      null,
      artifactId,
    );
    yield* projects.getProject({
      principal,
      projectId: current.artifact.projectId,
    });
    yield* authorization.requireContentSession(principal, current.artifact);
    return current;
  });

  const resolvePublicArtifact = Effect.fn(
    "ContentAccessService.resolvePublicArtifact",
  )(function*(artifactId: string) {
    const current = yield* visibility.requirePublicArtifact(artifactId);
    const {declaration} = yield* dependencies.repository.findRuntime(
      current.artifact.projectId,
      current.artifact.id,
    );
    const declared = declaredCapabilities(declaration);
    return {
      ...current,
      capabilities: publicViewerCapabilities.filter((name) =>
        name === "files"
          ? declared.files?.read === runtimeReadLevels.public
          : declared[name] !== undefined
      ),
      needsSignIn: needsSignIn(declaration),
      sharesDocuments: Object.values(declaration?.data.collections ?? {})
        .some(({read}) => read === runtimeReadLevels.public),
    };
  });

  return ContentAccessService.of({
    authorizeFileHost,
    authorizePreviewContent,
    authorizeVersionContent,
    exchangeContentBootstrap,
    issueContentBootstrap,
    issuePreviewLease,
    resolveMemberArtifact,
    resolvePublicArtifact,
  });
}

function sessionRequired(): Effect.Effect<never, ContentSessionRequired> {
  return Effect.fail(new ContentSessionRequired({
    message: "This artifact version requires an authorized content session.",
  }));
}
