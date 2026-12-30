import { createHash, timingSafeEqual } from "node:crypto";

import { Context, Effect, Layer, Redacted } from "effect";

import type { AuthenticatedApplicationSession } from "./authentication.js";
import {
  AuthenticationCache,
  type AuthenticationCachePolicy,
  defaultAuthenticationCachePolicy,
} from "./authentication-cache.js";
import {
  AuthenticationRequired,
  AuthorizationDenied,
  IdentityAdmissionDenied,
  IdentityConflict,
  IdentityNotFound,
} from "../core/errors.js";
import type {
  IdentityRepositoryFailure,
  LoginAttemptRejected,
} from "../core/errors.js";
import {
  type ApplicationSession,
  type ExternalIdentity,
  type ExternalIdentityAdmissionPolicy,
  type InstallationMember,
  type IssuedApplicationSession,
  type IssuedManagedApiKey,
  type LoginAttempt,
  type LoginSession,
  managedApiKeyCredentialPattern,
  type ManagedApiKey,
  memberStatuses,
  type StoredManagedApiKey,
} from "../core/installation-identity.js";
import {
  type GroupRolePolicy,
  groupMembershipRole,
  type MembershipSource,
  membershipSources,
} from "../core/group-role-policy.js";
import {
  administersInstallation,
  type AssignedRole,
  isDirectHumanPrincipal,
  isHumanAdministrator,
  isHumanOwner,
  isInteractiveSessionPrincipal,
  membershipRoles,
  principalCapabilities,
  principalCredentials,
  principalKinds,
  type MembershipRole,
  type Principal,
  type PrincipalCapability,
} from "../core/identity.js";

const allCapabilities = Object.values(principalCapabilities);
const localBrowserLoginProvider = "artifact-server-local";

/** One member in the list of an administrator. */
export interface ListedMember extends InstallationMember {
  /** False for a person whom someone admitted and who never signed in. */
  readonly signedIn: boolean;
}

/** One person who manages the members, for the people who need to ask. */
export interface ListedAdministrator {
  readonly displayName: string;
  readonly email: string;
  readonly id: string;
  readonly role: MembershipRole;
}

/** What a person sees about their own account. */
export interface OwnMembership {
  readonly displayName: string;
  readonly email: string;
  readonly role: MembershipRole;
}

export interface InstallationIdentityRepository {
  readonly activateMember: (
    installationId: string,
    memberId: string,
    updatedAt: string,
    mayChangeOwners: boolean,
  ) => Effect.Effect<
    InstallationMember,
    IdentityConflict | IdentityNotFound | IdentityRepositoryFailure
  >;
  readonly admitMember: (
    command: {
      readonly createdAt: string;
      readonly displayName: string;
      readonly email: string;
      readonly id: string;
      readonly installationId: string;
      readonly role: MembershipRole;
    },
  ) => Effect.Effect<InstallationMember, IdentityConflict | IdentityRepositoryFailure>;
  readonly bindExternalIdentity: (
    command: {
      readonly boundAt: string;
      readonly email: string;
      readonly memberId: string;
      readonly provider: string;
      readonly subject: string;
    },
  ) => Effect.Effect<void, IdentityConflict | IdentityRepositoryFailure>;
  readonly createApiKey: (
    key: StoredManagedApiKey,
  ) => Effect.Effect<ManagedApiKey, IdentityRepositoryFailure>;
  readonly createApplicationSession: (
    command: {
      readonly createdAt: string;
      readonly csrfDigest: string;
      readonly expiresAt: string;
      readonly id: string;
      readonly installationId: string;
      readonly memberId: string;
      readonly tokenDigest: string;
    },
  ) => Effect.Effect<ApplicationSession, IdentityRepositoryFailure>;
  readonly consumeLoginAttempt: (
    stateDigest: string,
    provider: string,
    consumedAt: string,
  ) => Effect.Effect<
    LoginAttempt,
    LoginAttemptRejected | IdentityRepositoryFailure
  >;
  readonly createLoginAttempt: (
    attempt: LoginAttempt,
  ) => Effect.Effect<void, IdentityRepositoryFailure>;
  readonly deactivateMember: (
    installationId: string,
    memberId: string,
    updatedAt: string,
    mayChangeOwners: boolean,
  ) => Effect.Effect<
    InstallationMember,
    IdentityConflict | IdentityNotFound | IdentityRepositoryFailure
  >;
  readonly findActiveMemberByEmail: (
    installationId: string,
    email: string,
  ) => Effect.Effect<InstallationMember | null, IdentityRepositoryFailure>;
  readonly findMemberByEmail: (
    installationId: string,
    email: string,
  ) => Effect.Effect<InstallationMember | null, IdentityRepositoryFailure>;
  readonly findMemberByExternalIdentity: (
    installationId: string,
    provider: string,
    subject: string,
  ) => Effect.Effect<InstallationMember | null, IdentityRepositoryFailure>;
  readonly findActiveMemberByExternalIdentity: (
    installationId: string,
    provider: string,
    subject: string,
  ) => Effect.Effect<InstallationMember | null, IdentityRepositoryFailure>;
  readonly findMember: (
    installationId: string,
    memberId: string,
  ) => Effect.Effect<InstallationMember | null, IdentityRepositoryFailure>;
  readonly findApiKey: (
    installationId: string,
    keyId: string,
  ) => Effect.Effect<StoredManagedApiKey | null, IdentityRepositoryFailure>;
  readonly findApplicationSession: (
    installationId: string,
    tokenDigest: string,
    requestTime: string,
  ) => Effect.Effect<ApplicationSession | null, IdentityRepositoryFailure>;
  readonly hasMembers: (
    installationId: string,
  ) => Effect.Effect<boolean, IdentityRepositoryFailure>;
  readonly listApiKeys: (
    installationId: string,
  ) => Effect.Effect<readonly ManagedApiKey[], IdentityRepositoryFailure>;
  readonly listMembers: (
    installationId: string,
  ) => Effect.Effect<readonly InstallationMember[], IdentityRepositoryFailure>;
  readonly listSignedInMemberIds: (
    installationId: string,
  ) => Effect.Effect<readonly string[], IdentityRepositoryFailure>;
  readonly revokeApiKey: (
    installationId: string,
    keyId: string,
    revokedAt: string,
  ) => Effect.Effect<ManagedApiKey, IdentityNotFound | IdentityRepositoryFailure>;
  readonly revokeApplicationSession: (
    installationId: string,
    tokenDigest: string,
    revokedAt: string,
  ) => Effect.Effect<void, IdentityRepositoryFailure>;
  readonly rotateApiKey: (
    installationId: string,
    previousKeyId: string,
    replacement: StoredManagedApiKey,
    revokedAt: string,
  ) => Effect.Effect<
    ManagedApiKey,
    IdentityConflict | IdentityNotFound | IdentityRepositoryFailure
  >;
  readonly updateMemberDisplayName: (
    installationId: string,
    memberId: string,
    displayName: string,
    updatedAt: string,
  ) => Effect.Effect<
    InstallationMember,
    IdentityNotFound | IdentityRepositoryFailure
  >;
  readonly updateMemberRole: (
    installationId: string,
    memberId: string,
    role: MembershipRole,
    updatedAt: string,
    mayChangeOwners: boolean,
  ) => Effect.Effect<
    InstallationMember,
    IdentityConflict | IdentityNotFound | IdentityRepositoryFailure
  >;
}

export interface IdentitySecretProvider {
  readonly digest: (value: string) => string;
  readonly issue: () => string;
}

export interface IdentityIdProvider {
  readonly apiKeyId: () => string;
  readonly memberId: () => string;
  readonly sessionId: () => string;
}

export interface InstallationAccessDependencies {
  /**
   * Bounded-staleness cache policy for successful session and managed-key
   * authentication, keyed by installation and credential digest. Omit it to
   * apply {@link defaultAuthenticationCachePolicy}; pass `null` to disable
   * caching. Only successes are cached, entries never outlive the credential's
   * own expiry, and local revocation paths evict, so a credential revoked in
   * another process may authenticate here for at most the TTL.
   */
  readonly authenticationCache?: AuthenticationCachePolicy | null;
  readonly bootstrapAdministratorEmail: string;
  readonly externalIdentityAdmissionPolicy?: ExternalIdentityAdmissionPolicy;
  readonly clock: {readonly now: () => Date};
  /**
   * Issuer groups that admit external identities and set their role. When
   * present, the groups decide admission, role, and reactivation, and the
   * bootstrap-email rule admits no one. Omit it or pass `null` to keep
   * administrator-managed membership.
   */
  readonly groupRolePolicy?: GroupRolePolicy | null;
  readonly ids: IdentityIdProvider;
  readonly installationId: string;
  readonly localBootstrapCredential: Redacted.Redacted | null;
  readonly localLoginAttemptLifetimeMilliseconds: number;
  /** Keep the installation's local-owner member permanently active. */
  readonly protectBootstrapAdministrator: boolean;
  readonly repository: InstallationIdentityRepository;
  readonly secrets: IdentitySecretProvider;
  readonly sessionLifetimeMilliseconds: number;
}

export interface AdmitMemberCommand {
  readonly displayName: string;
  readonly email: string;
  readonly principal: Principal;
  /** An owner names another owner with a change of role, never at admission. */
  readonly role: AssignedRole;
}

/** One person a member directory says should be an active member. */
export interface DirectoryMemberEntry {
  readonly displayName: string;
  /** Already normalized with {@link normalizeMemberEmail}. */
  readonly email: string;
  readonly role: AssignedRole;
}

/** What one directory reconciliation changed. */
export interface DirectoryReconciliation {
  readonly admitted: number;
  readonly deactivated: number;
  readonly reactivated: number;
  /**
   * Members the directory would demote or remove that stay as they are: the
   * last active owner, the last active administrator of an installation
   * without an owner, or the local owner.
   */
  readonly retained: number;
  readonly roleChanged: number;
  readonly unchanged: number;
}

export interface IssueApiKeyCommand {
  readonly capabilities: readonly PrincipalCapability[];
  readonly expiresAt: string;
  readonly memberId?: string;
  readonly name: string;
  readonly principal: Principal;
}

/** One short-lived credential intended for a single local browser navigation. */
export interface IssuedLocalBrowserLogin {
  readonly expiresAt: string;
  readonly token: Redacted.Redacted;
}

export interface InstallationAccessOperations {
  readonly admitMember: (
    command: AdmitMemberCommand,
  ) => Effect.Effect<
    InstallationMember,
    AuthorizationDenied | IdentityConflict | IdentityRepositoryFailure
  >;
  readonly authenticateManagedApiKey: (
    credential: Redacted.Redacted,
  ) => Effect.Effect<Principal, AuthenticationRequired | IdentityRepositoryFailure>;
  readonly authenticateExternalIdentity: (
    identity: ExternalIdentity,
  ) => Effect.Effect<
    Principal,
    IdentityAdmissionDenied | IdentityConflict | IdentityRepositoryFailure
  >;
  /**
   * Recognize an already-bound external subject without its profile. Answers
   * null under an issuer group policy, whose groups must be read every time.
   */
  readonly authenticateExternalSubject: (
    provider: string,
    subject: string,
  ) => Effect.Effect<Principal | null, IdentityRepositoryFailure>;
  readonly authenticateSession: (
    credential: Redacted.Redacted,
  ) => Effect.Effect<
    AuthenticatedApplicationSession,
    AuthenticationRequired | IdentityRepositoryFailure
  >;
  readonly completeExternalIdentity: (
    identity: ExternalIdentity,
  ) => Effect.Effect<
    IssuedApplicationSession,
    | IdentityAdmissionDenied
    | IdentityConflict
    | IdentityRepositoryFailure
  >;
  readonly deactivateMember: (
    principal: Principal,
    memberId: string,
  ) => Effect.Effect<
    InstallationMember,
    AuthorizationDenied | IdentityConflict | IdentityNotFound | IdentityRepositoryFailure
  >;
  readonly activateMember: (
    principal: Principal,
    memberId: string,
  ) => Effect.Effect<
    InstallationMember,
    AuthorizationDenied | IdentityConflict | IdentityNotFound | IdentityRepositoryFailure
  >;
  readonly updateMemberDisplayName: (
    principal: Principal,
    memberId: string,
    displayName: string,
  ) => Effect.Effect<
    InstallationMember,
    AuthorizationDenied | IdentityConflict | IdentityNotFound | IdentityRepositoryFailure
  >;
  readonly updateMemberRole: (
    principal: Principal,
    memberId: string,
    role: MembershipRole,
  ) => Effect.Effect<
    InstallationMember,
    AuthorizationDenied | IdentityConflict | IdentityNotFound | IdentityRepositoryFailure
  >;
  readonly issueApiKey: (
    command: IssueApiKeyCommand,
  ) => Effect.Effect<
    IssuedManagedApiKey,
    | AuthorizationDenied
    | IdentityConflict
    | IdentityNotFound
    | IdentityRepositoryFailure
  >;
  readonly listApiKeys: (
    principal: Principal,
  ) => Effect.Effect<readonly ManagedApiKey[], AuthorizationDenied | IdentityRepositoryFailure>;
  readonly listMembers: (
    principal: Principal,
  ) => Effect.Effect<
    readonly ListedMember[],
    AuthorizationDenied | IdentityRepositoryFailure
  >;
  /** The active owners and admins, whom each person with a login can ask. */
  readonly listAdministrators: (
    principal: Principal,
  ) => Effect.Effect<
    readonly ListedAdministrator[],
    AuthorizationDenied | IdentityRepositoryFailure
  >;
  /** The name, the email, and the role of the caller. */
  readonly describeSelf: (
    principal: Principal,
  ) => Effect.Effect<
    OwnMembership,
    AuthorizationDenied | IdentityRepositoryFailure
  >;
  readonly issueLocalBrowserLogin: (
    credential: Redacted.Redacted,
  ) => Effect.Effect<
    IssuedLocalBrowserLogin,
    AuthenticationRequired | IdentityRepositoryFailure
  >;
  readonly loginWithLocalBrowserToken: (
    token: Redacted.Redacted,
  ) => Effect.Effect<
    IssuedApplicationSession,
    IdentityConflict | IdentityRepositoryFailure | LoginAttemptRejected
  >;
  /** Issue a session for the stable administrator of a local-owner process. */
  readonly loginAsLocalOwner: () => Effect.Effect<
    IssuedApplicationSession,
    IdentityConflict | IdentityRepositoryFailure
  >;
  /** Whether administrators or the issuer's groups decide membership. */
  readonly membershipSource: MembershipSource;
  /**
   * Make the installation's human members match the given directory entries:
   * admit, restore, or re-role each entry, and deactivate every other active
   * member. A listed owner keeps that role. The last active owner and the local
   * owner stay as they are. Only an installation with issuer group roles may do
   * this, and an empty entry list is refused so a failed read can never
   * empty it.
   */
  readonly reconcileDirectoryMembers: (
    entries: readonly DirectoryMemberEntry[],
  ) => Effect.Effect<
    DirectoryReconciliation,
    IdentityConflict | IdentityRepositoryFailure
  >;
  readonly revokeApiKey: (
    principal: Principal,
    keyId: string,
  ) => Effect.Effect<
    ManagedApiKey,
    AuthorizationDenied | IdentityNotFound | IdentityRepositoryFailure
  >;
  /** Stop to accept a session or a key that ended outside this service. */
  readonly forgetCredential: (tokenDigest: string) => Effect.Effect<void>;
  readonly revokeSession: (
    credential: Redacted.Redacted,
  ) => Effect.Effect<void, IdentityRepositoryFailure>;
  readonly rotateApiKey: (
    principal: Principal,
    keyId: string,
  ) => Effect.Effect<
    IssuedManagedApiKey,
    AuthorizationDenied | IdentityConflict | IdentityNotFound | IdentityRepositoryFailure
  >;
}

/** Installation membership, browser-session, and managed-key lifecycle. */
export class InstallationAccessService extends Context.Service<
  InstallationAccessService,
  InstallationAccessOperations
>()("artifact-server/application/InstallationAccessService") {
  static readonly layer = (
    dependencies: InstallationAccessDependencies,
  ): Layer.Layer<InstallationAccessService> =>
    Layer.succeed(
      InstallationAccessService,
      makeInstallationAccessService(dependencies),
    );
}

/** Whether one of these members is an active owner. */
function hasActiveOwner(members: readonly InstallationMember[]): boolean {
  return members.some((member) =>
    member.status === memberStatuses.active &&
    member.role === membershipRoles.owner
  );
}

function makeInstallationAccessService(
  dependencies: InstallationAccessDependencies,
): InstallationAccessOperations {
  const cachePolicy = dependencies.authenticationCache === undefined
    ? defaultAuthenticationCachePolicy
    : dependencies.authenticationCache;
  const sessionCache = cachePolicy === null
    ? null
    : new AuthenticationCache<AuthenticatedApplicationSession>(cachePolicy);
  const apiKeyCache = cachePolicy === null
    ? null
    : new AuthenticationCache<Principal>(cachePolicy);
  const cacheKey = (digest: string): string =>
    `${dependencies.installationId}:${digest}`;
  // Session entries are keyed by token digest, not member, so the rare
  // membership mutations clear the whole cache instead of indexing it.
  const clearAuthenticationCaches = (): void => {
    sessionCache?.clear();
    apiKeyCache?.clear();
  };
  const groupRolePolicy = dependencies.groupRolePolicy ?? null;
  const membershipSource: MembershipSource = groupRolePolicy === null
    ? membershipSources.administrators
    : membershipSources.issuerGroups;
  const protectedOwnerEmail = dependencies.protectBootstrapAdministrator
    ? normalizeMemberEmail(dependencies.bootstrapAdministratorEmail)
    : null;
  const isProtectedOwner = (member: InstallationMember): boolean =>
    protectedOwnerEmail !== null && member.email === protectedOwnerEmail;

  const bootstrapEmail = normalizeMemberEmail(
    dependencies.bootstrapAdministratorEmail,
  );

  /**
   * The role a person has when a group grants them one. An active owner stays
   * owner. The configuration, not the group, names the first owner: the initial
   * administrator, while the installation has no active owner.
   */
  const roleWithGroups = (
    granted: AssignedRole,
    email: string,
    active: InstallationMember | null,
    ownerExists: boolean,
  ): MembershipRole => {
    if (active?.role === membershipRoles.owner) return membershipRoles.owner;
    return granted === membershipRoles.administrator &&
        email === bootstrapEmail && !ownerExists
      ? membershipRoles.owner
      : granted;
  };

  /** Refuse a manual membership decision that the issuer's groups own. */
  const refuseWhileGroupsDecide = (
    decision: string,
  ): Effect.Effect<void, IdentityConflict> =>
    groupRolePolicy === null
      ? Effect.void
      : Effect.fail(new IdentityConflict({
        message:
          `${decision} follows the identity provider's groups on this installation.`,
      }));

  /**
   * Give one active member the role its groups grant. The local owner keeps
   * their role, and so does the last active administrator of an installation
   * without an owner, so a refused demotion leaves the member unchanged.
   */
  const applyGroupMemberRole = Effect.fn(
    "InstallationAccessService.applyGroupMemberRole",
  )(function*(member: InstallationMember, role: MembershipRole, now: string) {
    if (member.role === role || isProtectedOwner(member)) {
      return {changed: false, member};
    }
    return yield* dependencies.repository.updateMemberRole(
      dependencies.installationId,
      member.id,
      role,
      now,
      true,
    ).pipe(
      Effect.map((changed) => ({changed: true, member: changed})),
      Effect.catchTag("IdentityConflict", () =>
        Effect.succeed({changed: false, member})),
    );
  });

  /**
   * Deactivate one member no configured group admits. Answers false when the
   * last-owner or local-owner rule keeps the member active.
   */
  const removeGroupMember = Effect.fn(
    "InstallationAccessService.removeGroupMember",
  )(function*(member: InstallationMember, now: string) {
    if (isProtectedOwner(member)) return false;
    return yield* dependencies.repository.deactivateMember(
      dependencies.installationId,
      member.id,
      now,
      true,
    ).pipe(
      Effect.as(true),
      Effect.catchTag("IdentityConflict", () => Effect.succeed(false)),
    );
  });

  /**
   * Restore a deactivated member with the role its groups grant. The role
   * changes first, while the member is inactive and so outside the count that
   * the last-owner rule protects. A group never gives back the role owner.
   */
  const restoreGroupMember = Effect.fn(
    "InstallationAccessService.restoreGroupMember",
  )(function*(member: InstallationMember, role: MembershipRole, now: string) {
    if (member.role !== role) {
      yield* dependencies.repository.updateMemberRole(
        dependencies.installationId,
        member.id,
        role,
        now,
        true,
      );
    }
    return yield* dependencies.repository.activateMember(
      dependencies.installationId,
      member.id,
      now,
      true,
    );
  });

  const issueSession = Effect.fn(
    "InstallationAccessService.issueSession",
  )(function*(member: InstallationMember, loginSession?: LoginSession) {
    const now = dependencies.clock.now();
    const token = dependencies.secrets.issue();
    const csrfToken = dependencies.secrets.issue();
    const expiresAt = new Date(
      now.getTime() + dependencies.sessionLifetimeMilliseconds,
    ).toISOString();
    const lifetime = loginSession === undefined ? {expiresAt} : {
      accountSessionDigest: loginSession.tokenDigest,
      expiresAt: loginSession.expiresAt < expiresAt
        ? loginSession.expiresAt
        : expiresAt,
    };
    const session = yield* dependencies.repository.createApplicationSession({
      ...lifetime,
      createdAt: now.toISOString(),
      csrfDigest: dependencies.secrets.digest(csrfToken),
      id: dependencies.ids.sessionId(),
      installationId: dependencies.installationId,
      memberId: member.id,
      tokenDigest: dependencies.secrets.digest(token),
    });
    return {csrfToken, session, token};
  });

  const requireLocalBootstrap = Effect.fn(
    "InstallationAccessService.requireLocalBootstrap",
  )(function*(credential: Redacted.Redacted) {
    const configuredCredential = dependencies.localBootstrapCredential;
    if (
      configuredCredential === null ||
      !identitySecretsEqual(
        Redacted.value(credential),
        Redacted.value(configuredCredential),
      )
    ) {
      return yield* Effect.fail(new AuthenticationRequired({
        message: "The local browser-login credential is invalid.",
      }));
    }
    return yield* Effect.void;
  });

  const issueLocalBrowserLogin = Effect.fn(
    "InstallationAccessService.issueLocalBrowserLogin",
  )(function*(credential: Redacted.Redacted) {
    yield* requireLocalBootstrap(credential);
    const now = dependencies.clock.now();
    const expiresAt = new Date(
      now.getTime() + dependencies.localLoginAttemptLifetimeMilliseconds,
    ).toISOString();
    const token = dependencies.secrets.issue();
    yield* dependencies.repository.createLoginAttempt({
      codeVerifier: "not-applicable",
      createdAt: now.toISOString(),
      expiresAt,
      nonce: null,
      provider: localBrowserLoginProvider,
      returnTo: "/",
      stateDigest: dependencies.secrets.digest(token),
    });
    return {
      expiresAt,
      token: Redacted.make(token, {label: "local-browser-login"}),
    };
  });

  const loginAsLocalOwner = Effect.fn(
    "InstallationAccessService.loginAsLocalOwner",
  )(function*() {
    const email = yield* normalizeEmail(dependencies.bootstrapAdministratorEmail);
    let member = yield* dependencies.repository.findActiveMemberByEmail(
      dependencies.installationId,
      email,
    );
    if (member === null) {
      if (yield* dependencies.repository.hasMembers(dependencies.installationId)) {
        return yield* Effect.fail(new IdentityConflict({
          message: "The configured local administrator is not an active member.",
        }));
      }
      member = yield* dependencies.repository.admitMember({
        createdAt: dependencies.clock.now().toISOString(),
        displayName: "Local administrator",
        email,
        id: dependencies.ids.memberId(),
        installationId: dependencies.installationId,
        role: membershipRoles.owner,
      });
    }
    if (member.role === membershipRoles.member) {
      return yield* Effect.fail(new IdentityConflict({
        message: "The configured local administrator is not an administrator.",
      }));
    }
    // A migration can give the role owner to an older administrator.
    if (member.role === membershipRoles.administrator) {
      member = yield* dependencies.repository.updateMemberRole(
        dependencies.installationId,
        member.id,
        membershipRoles.owner,
        dependencies.clock.now().toISOString(),
        true,
      );
      clearAuthenticationCaches();
    }
    return yield* issueSession(member);
  }, Effect.catchTag("IdentityNotFound", () =>
    Effect.fail(new IdentityConflict({
      message: "The configured local administrator is not an active member.",
    }))));

  const loginWithLocalBrowserToken = Effect.fn(
    "InstallationAccessService.loginWithLocalBrowserToken",
  )(function*(token: Redacted.Redacted) {
    yield* dependencies.repository.consumeLoginAttempt(
      dependencies.secrets.digest(Redacted.value(token)),
      localBrowserLoginProvider,
      dependencies.clock.now().toISOString(),
    );
    return yield* loginAsLocalOwner();
  });

  const completeExternalIdentity = Effect.fn(
    "InstallationAccessService.completeExternalIdentity",
  )(function*(identity: ExternalIdentity) {
    const member = yield* resolveExternalMember(identity, true);
    return yield* issueSession(member, identity.loginSession);
  });

  /**
   * Make one signing-in person's membership match the role their reported
   * groups grant: admit or restore them, change their role, or deactivate them
   * and refuse admission. A sign-in that reports no groups claim carries no
   * group information, so an active member keeps their role and status and
   * anyone else is refused.
   */
  const applyGroupRole = Effect.fn(
    "InstallationAccessService.applyGroupRole",
  )(function*(
    policy: GroupRolePolicy,
    identity: ExternalIdentity,
    email: string,
    active: InstallationMember | null,
  ) {
    if (identity.groups === null) {
      if (active !== null) return active;
      return yield* Effect.fail(new IdentityAdmissionDenied({
        message:
          "The login provider did not report this person's groups, so they cannot be admitted.",
      }));
    }
    const granted = groupMembershipRole(policy, identity.groups);
    const now = dependencies.clock.now().toISOString();
    if (granted === null) {
      if (active !== null) {
        if (!(yield* removeGroupMember(active, now))) return active;
        clearAuthenticationCaches();
      }
      return yield* Effect.fail(new IdentityAdmissionDenied({
        message: "This person is not in a group admitted to Artifact Lib.",
      }));
    }
    // Only the initial administrator can become owner here, so nobody else
    // pays for a read of the members at each sign-in.
    const role = roleWithGroups(
      granted,
      email,
      active,
      email !== bootstrapEmail || hasActiveOwner(
        yield* dependencies.repository.listMembers(dependencies.installationId),
      ),
    );
    if (active !== null) {
      const applied = yield* applyGroupMemberRole(active, role, now);
      if (applied.changed) clearAuthenticationCaches();
      return applied.member;
    }
    // Admitting or restoring someone needs the provider to have asserted the
    // address verified, as automatic admission does (decision 0033).
    if (!identity.emailVerifiedAsserted) {
      return yield* Effect.fail(new IdentityAdmissionDenied({
        message:
          "The login provider did not assert this person's email address as verified, so they cannot be admitted.",
      }));
    }
    // A member deactivated earlier keeps its email, so restore that member
    // rather than admitting a second one under the same address.
    const members = yield* dependencies.repository.listMembers(
      dependencies.installationId,
    );
    const previous = members.find((candidate) => candidate.email === email);
    if (previous !== undefined) {
      const restored = yield* restoreGroupMember(previous, role, now);
      clearAuthenticationCaches();
      return restored;
    }
    return yield* dependencies.repository.admitMember({
      createdAt: now,
      displayName: identity.displayName,
      email,
      id: dependencies.ids.memberId(),
      installationId: dependencies.installationId,
      role,
    });
  }, Effect.catchTag("IdentityNotFound", () =>
    Effect.fail(new IdentityConflict({
      message: "The member changed while its groups were applied.",
    }))));

  /**
   * Resolve one external identity under issuer group roles. The groups alone
   * decide admission, so automatic admission never applies here (decision
   * 0034). A steady-state sign-in or MCP call writes nothing: the role and
   * status change only when the groups differ, and the subject binding is
   * written only when it does not already name this member.
   */
  const resolveGroupMember = Effect.fn(
    "InstallationAccessService.resolveGroupMember",
  )(function*(
    policy: GroupRolePolicy,
    identity: ExternalIdentity,
    email: string,
  ) {
    const bound = yield* dependencies.repository.findActiveMemberByExternalIdentity(
      dependencies.installationId,
      identity.provider,
      identity.subject,
    );
    const active = bound ?? (yield* dependencies.repository.findActiveMemberByEmail(
      dependencies.installationId,
      email,
    ));
    const member = yield* applyGroupRole(policy, identity, email, active);
    if (bound?.id !== member.id) {
      yield* dependencies.repository.bindExternalIdentity({
        boundAt: dependencies.clock.now().toISOString(),
        email,
        memberId: member.id,
        provider: identity.provider,
        subject: identity.subject,
      });
    }
    return member;
  });

  const resolveExternalMember = Effect.fn(
    "InstallationAccessService.resolveExternalMember",
  )(function*(identity: ExternalIdentity, browserLogin = false) {
    if (!identity.emailVerified) {
      return yield* Effect.fail(new IdentityAdmissionDenied({
        message: "The login provider did not verify the email address.",
      }));
    }
    const email = yield* normalizeEmail(identity.email);
    if (groupRolePolicy !== null) {
      return yield* resolveGroupMember(groupRolePolicy, identity, email);
    }
    const policy = browserLogin &&
        dependencies.externalIdentityAdmissionPolicy?.provider === identity.provider
      ? dependencies.externalIdentityAdmissionPolicy
      : null;
    let member = yield* policy === null
      ? dependencies.repository.findActiveMemberByExternalIdentity(
        dependencies.installationId, identity.provider, identity.subject,
      )
      : dependencies.repository.findMemberByExternalIdentity(
        dependencies.installationId, identity.provider, identity.subject,
      );
    if (member !== null && member.status !== memberStatuses.active) {
      return yield* Effect.fail(new IdentityAdmissionDenied({
        message: "This person has not been admitted to Artifact Lib.",
      }));
    }
    if (member === null) {
      member = yield* policy === null
        ? dependencies.repository.findActiveMemberByEmail(dependencies.installationId, email)
        : dependencies.repository.findMemberByEmail(dependencies.installationId, email);
    }
    if (member !== null && member.status !== memberStatuses.active) {
      return yield* Effect.fail(new IdentityAdmissionDenied({
        message: "This person has not been admitted to Artifact Lib.",
      }));
    }
    if (member === null) {
      const hasMembers = yield* dependencies.repository.hasMembers(
        dependencies.installationId,
      );
      const bootstrapAdministratorEmail = yield* normalizeEmail(
        dependencies.bootstrapAdministratorEmail,
      );
      const bootstrap = !hasMembers && email === bootstrapAdministratorEmail;
      const automatic = hasMembers && policy !== null &&
        admitsAutomatically(policy, identity, email);
      if (!bootstrap && !automatic) {
        return yield* Effect.fail(new IdentityAdmissionDenied({
          message: "This person has not been admitted to Artifact Lib.",
        }));
      }
      const admission = dependencies.repository.admitMember({
        createdAt: dependencies.clock.now().toISOString(),
        displayName: identity.displayName,
        email,
        id: dependencies.ids.memberId(),
        installationId: dependencies.installationId,
        role: bootstrap ? membershipRoles.owner : membershipRoles.member,
      });
      member = yield* bootstrap || policy === null ? admission : admission.pipe(
        Effect.catchTag("IdentityConflict", (conflict) => Effect.gen(function*() {
          const admitted = yield* dependencies.repository.findMemberByEmail(
            dependencies.installationId, email,
          );
          if (admitted === null) return yield* Effect.fail(conflict);
          if (admitted.status !== memberStatuses.active) {
            return yield* Effect.fail(new IdentityAdmissionDenied({
              message: "This person has not been admitted to Artifact Lib.",
            }));
          }
          return admitted;
        })),
      );
    }
    yield* dependencies.repository.bindExternalIdentity({
      boundAt: dependencies.clock.now().toISOString(),
      email,
      memberId: member.id,
      provider: identity.provider,
      subject: identity.subject,
    });
    return member;
  });

  const authenticateExternalIdentity = Effect.fn(
    "InstallationAccessService.authenticateExternalIdentity",
  )(function*(identity: ExternalIdentity) {
    return humanPrincipal(yield* resolveExternalMember(identity));
  });

  const authenticateExternalSubject = Effect.fn(
    "InstallationAccessService.authenticateExternalSubject",
  )(function*(provider: string, subject: string) {
    if (groupRolePolicy !== null) return null;
    const member = yield* dependencies.repository.findActiveMemberByExternalIdentity(
      dependencies.installationId,
      provider,
      subject,
    );
    return member === null ? null : humanPrincipal(member);
  });

  const authenticateSession = Effect.fn(
    "InstallationAccessService.authenticateSession",
  )(function*(credential: Redacted.Redacted) {
    const now = dependencies.clock.now();
    const tokenDigest = dependencies.secrets.digest(Redacted.value(credential));
    const cached = sessionCache?.get(cacheKey(tokenDigest), now.getTime());
    if (cached !== undefined) return cached;
    const session = yield* dependencies.repository.findApplicationSession(
      dependencies.installationId,
      tokenDigest,
      now.toISOString(),
    );
    if (session === null) {
      return yield* Effect.fail(new AuthenticationRequired({
        message: "A valid application session is required.",
      }));
    }
    const authenticated: AuthenticatedApplicationSession = {
      csrfDigest: session.csrfDigest,
      expiresAt: session.expiresAt,
      principal: {
        ...humanPrincipal(session.member),
        credential: principalCredentials.applicationSession,
      },
    };
    sessionCache?.set(
      cacheKey(tokenDigest),
      authenticated,
      now.getTime(),
      new Date(session.expiresAt).getTime(),
    );
    return authenticated;
  });

  const authenticateManagedApiKey = Effect.fn(
    "InstallationAccessService.authenticateManagedApiKey",
  )(function*(credential: Redacted.Redacted) {
    const raw = Redacted.value(credential);
    const parsed = managedApiKeyCredentialPattern.exec(raw);
    if (parsed === null || parsed[1] === undefined) {
      return yield* invalidApiKey();
    }
    const presentedDigest = dependencies.secrets.digest(raw);
    const requestTime = dependencies.clock.now();
    const cached = apiKeyCache?.get(
      cacheKey(presentedDigest),
      requestTime.getTime(),
    );
    if (cached !== undefined) return cached;
    const key = yield* dependencies.repository.findApiKey(
      dependencies.installationId,
      parsed[1],
    );
    const now = requestTime.toISOString();
    if (
      key === null || key.revokedAt !== null || key.expiresAt <= now ||
      !identitySecretsEqual(presentedDigest, key.secretDigest)
    ) {
      return yield* invalidApiKey();
    }
    const principal: Principal = {
      authorizedByPrincipalId: key.authorizedByPrincipalId,
      capabilities: key.capabilities,
      displayName: key.name,
      id: key.principalId,
      installationId: key.installationId,
      kind: key.principalKind,
      membershipRole: membershipRoles.member,
    };
    apiKeyCache?.set(
      cacheKey(presentedDigest),
      principal,
      requestTime.getTime(),
      new Date(key.expiresAt).getTime(),
    );
    return principal;
  });

  const admitMember = Effect.fn(
    "InstallationAccessService.admitMember",
  )(function*(command: AdmitMemberCommand) {
    yield* requireAdministrator(command.principal, dependencies.installationId);
    yield* refuseWhileGroupsDecide("Admission");
    const displayName = yield* requireText(command.displayName, "display name");
    const email = yield* normalizeEmail(command.email);
    return yield* dependencies.repository.admitMember({
      createdAt: dependencies.clock.now().toISOString(),
      displayName,
      email,
      id: dependencies.ids.memberId(),
      installationId: dependencies.installationId,
      role: command.role,
    });
  });

  const listMembers = Effect.fn(
    "InstallationAccessService.listMembers",
  )(function*(principal: Principal) {
    yield* requireAdministrator(principal, dependencies.installationId);
    const [members, signedIn] = yield* Effect.all([
      dependencies.repository.listMembers(dependencies.installationId),
      dependencies.repository.listSignedInMemberIds(dependencies.installationId),
    ], {concurrency: 2});
    const known = new Set(signedIn);
    return members.map((member): ListedMember =>
      Object.assign({signedIn: known.has(member.id)}, member));
  });

  const requirePerson = Effect.fnUntraced(function*(principal: Principal) {
    if (
      principal.installationId === dependencies.installationId &&
      isDirectHumanPrincipal(principal)
    ) return;
    yield* new AuthorizationDenied({
      message: "Only a person with a login can read this.",
    });
  });

  const listAdministrators = Effect.fn(
    "InstallationAccessService.listAdministrators",
  )(function*(principal: Principal) {
    yield* requirePerson(principal);
    const members = yield* dependencies.repository.listMembers(
      dependencies.installationId,
    );
    const administrators = members.filter(({role, status}) =>
      status === memberStatuses.active && administersInstallation(role));
    const ofRole = (role: MembershipRole): readonly ListedAdministrator[] =>
      administrators.filter((member) => member.role === role)
        .map(({displayName, email, id}) => ({displayName, email, id, role}));
    return [
      ...ofRole(membershipRoles.owner),
      ...ofRole(membershipRoles.administrator),
    ];
  });

  const describeSelf = Effect.fn(
    "InstallationAccessService.describeSelf",
  )(function*(principal: Principal) {
    yield* requirePerson(principal);
    const member = yield* dependencies.repository.findMember(
      dependencies.installationId,
      principal.id,
    );
    if (member === null) {
      return yield* new AuthorizationDenied({
        message: "Only a person with a login can read this.",
      });
    }
    return {
      displayName: member.displayName,
      email: member.email,
      role: member.role,
    };
  });

  /**
   * Report whether this change takes or gives the role or the access of an
   * owner, which needs an owner. The session can come from a cache of another
   * replica, so the role of the caller is read again.
   */
  const requireOwnerForOwners = Effect.fn(
    "InstallationAccessService.requireOwnerForOwners",
  )(function*(
    principal: Principal,
    memberId: string,
    role: MembershipRole | null,
  ) {
    const target = yield* dependencies.repository.findMember(
      dependencies.installationId,
      memberId,
    );
    if (role !== membershipRoles.owner && target?.role !== membershipRoles.owner) {
      return false;
    }
    const caller = isHumanOwner(principal)
      ? yield* dependencies.repository.findMember(
        dependencies.installationId,
        principal.id,
      )
      : null;
    if (
      caller?.status !== memberStatuses.active ||
      caller.role !== membershipRoles.owner
    ) {
      return yield* Effect.fail(new AuthorizationDenied({
        message: "Only an owner can change the role or the access of an owner.",
      }));
    }
    return true;
  });

  // Local-owner mode keeps its stable administrator: no other administrator
  // may deactivate it or change its role.
  const refuseProtectedBootstrapAdministrator = Effect.fn(
    "InstallationAccessService.refuseProtectedBootstrapAdministrator",
  )(function*(memberId: string, message: string) {
    if (!dependencies.protectBootstrapAdministrator) return;
    const [member, bootstrapAdministratorEmail] = yield* Effect.all([
      dependencies.repository.findMember(
        dependencies.installationId,
        memberId,
      ),
      normalizeEmail(dependencies.bootstrapAdministratorEmail),
    ]);
    if (member?.email === bootstrapAdministratorEmail) {
      yield* Effect.fail(new IdentityConflict({message}));
    }
  });

  const deactivateMember = Effect.fn(
    "InstallationAccessService.deactivateMember",
  )(function*(principal: Principal, memberId: string) {
    yield* requireAdministrator(principal, dependencies.installationId);
    if (principal.id === memberId) {
      return yield* Effect.fail(new IdentityConflict({
        message: "An administrator cannot deactivate their current member.",
      }));
    }
    yield* refuseProtectedBootstrapAdministrator(
      memberId,
      "The local-owner administrator cannot be deactivated.",
    );
    const mayChangeOwners = yield* requireOwnerForOwners(principal, memberId, null);
    const member = yield* dependencies.repository.deactivateMember(
      dependencies.installationId,
      memberId,
      dependencies.clock.now().toISOString(),
      mayChangeOwners,
    );
    // Session entries are keyed by token digest, not member, so this rare
    // administrative mutation clears the whole cache instead of indexing it.
    sessionCache?.clear();
    apiKeyCache?.clear();
    return member;
  });

  const activateMember = Effect.fn(
    "InstallationAccessService.activateMember",
  )(function*(principal: Principal, memberId: string) {
    yield* requireAdministrator(principal, dependencies.installationId);
    yield* refuseWhileGroupsDecide("Reactivation");
    const mayChangeOwners = yield* requireOwnerForOwners(principal, memberId, null);
    const member = yield* dependencies.repository.activateMember(
      dependencies.installationId,
      memberId,
      dependencies.clock.now().toISOString(),
      mayChangeOwners,
    );
    // Session entries are keyed by token digest, not member, so this rare
    // administrative mutation clears the whole cache instead of indexing it.
    sessionCache?.clear();
    apiKeyCache?.clear();
    return member;
  });

  const updateMemberDisplayName = Effect.fn(
    "InstallationAccessService.updateMemberDisplayName",
  )(function*(principal: Principal, memberId: string, displayName: string) {
    yield* requireAdministrator(principal, dependencies.installationId);
    const member = yield* dependencies.repository.updateMemberDisplayName(
      dependencies.installationId,
      memberId,
      displayName,
      dependencies.clock.now().toISOString(),
    );
    // Display names surface on comments and member listings; clear the whole
    // cache so stale principals stop serving the previous name.
    sessionCache?.clear();
    apiKeyCache?.clear();
    return member;
  });

  const updateMemberRole = Effect.fn(
    "InstallationAccessService.updateMemberRole",
  )(function*(principal: Principal, memberId: string, role: MembershipRole) {
    yield* requireAdministrator(principal, dependencies.installationId);
    if (principal.id === memberId) {
      return yield* Effect.fail(new IdentityConflict({
        message: "An administrator cannot change their own role.",
      }));
    }
    yield* refuseProtectedBootstrapAdministrator(
      memberId,
      "The local-owner administrator role cannot be changed.",
    );
    const mayChangeOwners = yield* requireOwnerForOwners(principal, memberId, role);
    // No group gives the role owner, so an owner decides it on every installation.
    if (!mayChangeOwners) yield* refuseWhileGroupsDecide("A member's role");
    const member = yield* dependencies.repository.updateMemberRole(
      dependencies.installationId,
      memberId,
      role,
      dependencies.clock.now().toISOString(),
      mayChangeOwners,
    );
    // Role changes must take effect on in-flight sessions; clear the whole
    // cache instead of indexing it (same rationale as deactivation).
    sessionCache?.clear();
    apiKeyCache?.clear();
    return member;
  });

  const issueApiKey = Effect.fn(
    "InstallationAccessService.issueApiKey",
  )(function*(command: IssueApiKeyCommand) {
    yield* requireAdministrator(command.principal, dependencies.installationId);
    const capabilities = yield* normalizeCapabilities(command.capabilities);
    const expiresAt = yield* requireFutureDate(
      command.expiresAt,
      dependencies.clock.now(),
    );
    const name = yield* requireText(command.name, "API key name");
    const id = dependencies.ids.apiKeyId();
    const secret = dependencies.secrets.issue();
    const token = `as_key_${id}_${secret}`;
    const member = command.memberId === undefined
      ? null
      : yield* dependencies.repository.findMember(
        dependencies.installationId,
        command.memberId,
      );
    if (command.memberId !== undefined && member?.status !== memberStatuses.active) {
      return yield* Effect.fail(new IdentityNotFound({
        message: "The active member for this API key does not exist.",
      }));
    }
    const key: StoredManagedApiKey = {
      authorizedByPrincipalId: command.principal.id,
      capabilities,
      createdAt: dependencies.clock.now().toISOString(),
      expiresAt,
      id,
      installationId: dependencies.installationId,
      name,
      prefix: token.slice(0, Math.min(token.length, 32)),
      principalId: member?.id ?? `service:${id}`,
      principalKind: member === null ? principalKinds.service : principalKinds.human,
      revokedAt: null,
      rotatedFromId: null,
      secretDigest: dependencies.secrets.digest(token),
    };
    const apiKey = yield* dependencies.repository.createApiKey(key);
    return {apiKey, token};
  });

  // A member manages only their own keys, and only from an interactive
  // browser session: a key authenticating as its owner must never be able to
  // replace itself and lock the owner out. The session may come from a warm
  // cache, so membership is re-read here; a member deactivated on another
  // replica is refused even before that cache entry expires.
  const requireApiKeySelfService = Effect.fn(
    "InstallationAccessService.requireApiKeySelfService",
  )(function*(principal: Principal) {
    if (
      principal.installationId !== dependencies.installationId ||
      !isInteractiveSessionPrincipal(principal)
    ) {
      return yield* Effect.fail(new AuthorizationDenied({
        message:
          "An administrator, or a member signed in through the browser, is required to manage API keys.",
      }));
    }
    const member = yield* dependencies.repository.findMember(
      dependencies.installationId,
      principal.id,
    );
    if (member?.status !== memberStatuses.active) {
      return yield* Effect.fail(new AuthorizationDenied({
        message: "An active Artifact Server member is required.",
      }));
    }
    return member;
  });

  const listApiKeys = Effect.fn(
    "InstallationAccessService.listApiKeys",
  )(function*(principal: Principal) {
    if (isAdministratorOf(principal, dependencies.installationId)) {
      return yield* dependencies.repository.listApiKeys(dependencies.installationId);
    }
    const member = yield* requireApiKeySelfService(principal);
    const apiKeys = yield* dependencies.repository.listApiKeys(
      dependencies.installationId,
    );
    return apiKeys.filter((apiKey) => isOwnedByMember(apiKey, member.id));
  });

  const revokeApiKey = Effect.fn(
    "InstallationAccessService.revokeApiKey",
  )(function*(principal: Principal, keyId: string) {
    yield* requireAdministrator(principal, dependencies.installationId);
    const revoked = yield* dependencies.repository.revokeApiKey(
      dependencies.installationId,
      keyId,
      dependencies.clock.now().toISOString(),
    );
    // Key entries are keyed by presented-credential digest, not key id, so
    // this rare administrative mutation clears the cache instead of indexing.
    apiKeyCache?.clear();
    return revoked;
  });

  const rotateApiKey = Effect.fn(
    "InstallationAccessService.rotateApiKey",
  )(function*(principal: Principal, keyId: string) {
    const ownerId = isAdministratorOf(principal, dependencies.installationId)
      ? null
      : (yield* requireApiKeySelfService(principal)).id;
    const now = dependencies.clock.now();
    const previous = yield* dependencies.repository.findApiKey(
      dependencies.installationId,
      keyId,
    );
    // A member's listing never shows another principal's key, so rotation
    // answers for that key exactly as for one that does not exist.
    if (
      previous === null ||
      (ownerId !== null && !isOwnedByMember(previous, ownerId))
    ) {
      return yield* Effect.fail(new IdentityNotFound({
        message: "The API key does not exist.",
      }));
    }
    if (previous.revokedAt !== null || previous.expiresAt <= now.toISOString()) {
      return yield* Effect.fail(new IdentityConflict({
        message: "A revoked or expired API key cannot be rotated.",
      }));
    }
    const replacementId = dependencies.ids.apiKeyId();
    const secret = dependencies.secrets.issue();
    const token = `as_key_${replacementId}_${secret}`;
    const replacement: StoredManagedApiKey = {
      ...previous,
      createdAt: now.toISOString(),
      id: replacementId,
      prefix: token.slice(0, Math.min(token.length, 32)),
      revokedAt: null,
      rotatedFromId: previous.id,
      secretDigest: dependencies.secrets.digest(token),
    };
    const apiKey = yield* dependencies.repository.rotateApiKey(
      dependencies.installationId,
      previous.id,
      replacement,
      now.toISOString(),
    );
    apiKeyCache?.clear();
    return {apiKey, token};
  });

  const revokeSession = Effect.fn(
    "InstallationAccessService.revokeSession",
  )(function*(credential: Redacted.Redacted) {
    const tokenDigest = dependencies.secrets.digest(Redacted.value(credential));
    yield* dependencies.repository.revokeApplicationSession(
      dependencies.installationId,
      tokenDigest,
      dependencies.clock.now().toISOString(),
    );
    sessionCache?.evict(cacheKey(tokenDigest));
  });

  const forgetCredential = (tokenDigest: string) => Effect.sync(() => {
    sessionCache?.evict(cacheKey(tokenDigest));
    apiKeyCache?.evict(cacheKey(tokenDigest));
  });

  const reconcileDirectoryMembers = Effect.fn(
    "InstallationAccessService.reconcileDirectoryMembers",
  )(function*(entries: readonly DirectoryMemberEntry[]) {
    if (groupRolePolicy === null) {
      return yield* Effect.fail(new IdentityConflict({
        message: "Directory sync requires issuer group roles.",
      }));
    }
    if (entries.length === 0) {
      return yield* Effect.fail(new IdentityConflict({
        message: "Directory sync refuses an empty directory.",
      }));
    }
    const desired = new Map<string, DirectoryMemberEntry>();
    for (const entry of entries) {
      if (normalizeMemberEmail(entry.email) !== entry.email) {
        return yield* Effect.fail(new IdentityConflict({
          message: "Directory entries must carry normalized email addresses.",
        }));
      }
      desired.set(entry.email, entry);
    }
    const now = dependencies.clock.now().toISOString();
    const members = yield* dependencies.repository.listMembers(
      dependencies.installationId,
    );
    const byEmail = new Map(members.map((member) => [member.email, member]));
    const ownerExists = hasActiveOwner(members);
    let admitted = 0;
    let deactivated = 0;
    let reactivated = 0;
    let retained = 0;
    let roleChanged = 0;
    let unchanged = 0;
    const demotions: InstallationMember[] = [];
    // Admissions, restorations, and promotions run first, so a new owner or
    // administrator exists before anyone the last-owner rule protects is
    // demoted or removed.
    for (const entry of [...desired.values()].toSorted((left, right) =>
      left.email.localeCompare(right.email)
    )) {
      const member = byEmail.get(entry.email);
      const role = roleWithGroups(
        entry.role,
        entry.email,
        member?.status === memberStatuses.active ? member : null,
        ownerExists,
      );
      if (member === undefined) {
        yield* dependencies.repository.admitMember({
          createdAt: now,
          displayName: entry.displayName,
          email: entry.email,
          id: dependencies.ids.memberId(),
          installationId: dependencies.installationId,
          role,
        });
        admitted += 1;
      } else if (member.status !== memberStatuses.active) {
        yield* restoreGroupMember(member, role, now);
        reactivated += 1;
      } else if (member.role === role) {
        unchanged += 1;
      } else if (role !== membershipRoles.member) {
        yield* applyGroupMemberRole(member, role, now);
        roleChanged += 1;
      } else {
        demotions.push(member);
      }
    }
    for (const member of demotions) {
      const applied = yield* applyGroupMemberRole(
        member,
        membershipRoles.member,
        now,
      );
      if (applied.changed) roleChanged += 1;
      else retained += 1;
    }
    for (const member of members) {
      if (member.status !== memberStatuses.active || desired.has(member.email)) {
        continue;
      }
      if (yield* removeGroupMember(member, now)) deactivated += 1;
      else retained += 1;
    }
    if (admitted + deactivated + reactivated + roleChanged > 0) {
      clearAuthenticationCaches();
    }
    const reconciliation: DirectoryReconciliation = {
      admitted,
      deactivated,
      reactivated,
      retained,
      roleChanged,
      unchanged,
    };
    return reconciliation;
  }, Effect.catchTag("IdentityNotFound", () =>
    Effect.fail(new IdentityConflict({
      message: "A member changed while the directory was applied.",
    }))));

  return InstallationAccessService.of({
    admitMember,
    authenticateExternalIdentity,
    authenticateExternalSubject,
    authenticateManagedApiKey,
    authenticateSession,
    completeExternalIdentity,
    activateMember,
    deactivateMember,
    forgetCredential,
    issueApiKey,
    issueLocalBrowserLogin,
    loginAsLocalOwner,
    updateMemberDisplayName,
    updateMemberRole,
    listApiKeys,
    describeSelf,
    listAdministrators,
    listMembers,
    loginWithLocalBrowserToken,
    membershipSource,
    reconcileDirectoryMembers,
    revokeApiKey,
    revokeSession,
    rotateApiKey,
  });
}

function humanPrincipal(member: InstallationMember): Principal {
  return {
    authorizedByPrincipalId: null,
    capabilities: [],
    displayName: member.displayName,
    id: member.id,
    installationId: member.installationId,
    kind: principalKinds.human,
    membershipRole: member.role,
  };
}

function isAdministratorOf(
  principal: Principal,
  installationId: string,
): boolean {
  return principal.installationId === installationId &&
    isHumanAdministrator(principal);
}

function isOwnedByMember(apiKey: ManagedApiKey, memberId: string): boolean {
  return apiKey.principalKind === principalKinds.human &&
    apiKey.principalId === memberId;
}

function requireAdministrator(
  principal: Principal,
  installationId: string,
): Effect.Effect<void, AuthorizationDenied> {
  return isAdministratorOf(principal, installationId)
    ? Effect.void
    : Effect.fail(new AuthorizationDenied({
      message: "An Artifact Server administrator is required.",
    }));
}

function invalidApiKey(): Effect.Effect<never, AuthenticationRequired> {
  return Effect.fail(new AuthenticationRequired({
    message: "A valid Artifact Server API key is required.",
  }));
}

/** The stored form of one member email, or null when it is not an address. */
export function normalizeMemberEmail(value: string): string | null {
  const normalized = value.trim().toLocaleLowerCase("en-US");
  return normalized.length < 3 || normalized.length > 320 ||
      !normalized.includes("@")
    ? null
    : normalized;
}

/**
 * Decide whether an opt-in policy admits an unknown browser identity. The
 * provider must have asserted the email verified, and a nonempty domain list
 * must contain the exact domain after the last `@`. The caller admits only
 * with the member role.
 */
function admitsAutomatically(
  policy: ExternalIdentityAdmissionPolicy,
  identity: ExternalIdentity,
  normalizedEmail: string,
): boolean {
  if (!identity.emailVerifiedAsserted) return false;
  if (policy.allowedEmailDomains.length === 0) return true;
  const domain = normalizedEmail.slice(normalizedEmail.lastIndexOf("@") + 1);
  return policy.allowedEmailDomains.includes(domain);
}

const normalizeEmail = Effect.fn("InstallationAccessService.normalizeEmail")(
  function*(value: string): Effect.fn.Return<string, IdentityConflict> {
    const normalized = normalizeMemberEmail(value);
    if (normalized === null) {
      return yield* new IdentityConflict({
        message: "A valid email address is required.",
      });
    }
    return normalized;
  },
);

const requireText = Effect.fn("InstallationAccessService.requireText")(
  function*(value: string, label: string): Effect.fn.Return<string, IdentityConflict> {
    const normalized = value.trim();
    if (normalized.length < 1 || normalized.length > 200) {
      return yield* new IdentityConflict({
        message: `A valid ${label} is required.`,
      });
    }
    return normalized;
  },
);

const requireFutureDate = Effect.fn("InstallationAccessService.requireFutureDate")(
  function*(value: string, now: Date): Effect.fn.Return<string, IdentityConflict> {
    const parsed = new Date(value);
    if (!Number.isFinite(parsed.getTime()) || parsed.getTime() <= now.getTime()) {
      return yield* new IdentityConflict({
        message: "The API key expiration must be a future date and time.",
      });
    }
    return parsed.toISOString();
  },
);

const normalizeCapabilities = Effect.fn(
  "InstallationAccessService.normalizeCapabilities",
)(function*(
  capabilities: readonly PrincipalCapability[],
): Effect.fn.Return<readonly PrincipalCapability[], IdentityConflict> {
  const unique = [...new Set(capabilities)];
  if (
    unique.length === 0 ||
    unique.some((capability) => !allCapabilities.includes(capability))
  ) {
    return yield* new IdentityConflict({
      message: "At least one recognized API key capability is required.",
    });
  }
  return unique.toSorted();
});

/** Constant-time comparison for identity secrets presented by a caller. */
export function identitySecretsEqual(actual: string, expected: string): boolean {
  const actualBytes = Buffer.from(actual);
  const expectedBytes = Buffer.from(expected);
  return actualBytes.byteLength === expectedBytes.byteLength &&
    timingSafeEqual(actualBytes, expectedBytes);
}

/** SHA-256 secret digests used by local installation adapters. */
export function digestIdentitySecret(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}
