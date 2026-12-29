/** Principal kinds recognized by Artifact Server policy. */
export const principalKinds = {
  human: "human",
  service: "service",
} as const;

/** One provider-neutral principal kind. */
export type PrincipalKind =
  (typeof principalKinds)[keyof typeof principalKinds];

/** Installation membership roles. An owner has each right of an administrator. */
export const membershipRoles = {
  administrator: "administrator",
  member: "member",
  owner: "owner",
} as const;

/** One installation membership role. */
export type MembershipRole =
  (typeof membershipRoles)[keyof typeof membershipRoles];

/** The roles that a group of an identity provider or an admission can give. */
export type AssignedRole = Exclude<MembershipRole, typeof membershipRoles.owner>;

/** Determine whether a role has the rights of an administrator. */
export function administersInstallation(role: MembershipRole): boolean {
  return role === membershipRoles.owner || role === membershipRoles.administrator;
}

/** Explicit capabilities assignable to API keys and service principals. */
export const principalCapabilities = {
  connectAgents: "agent:connect",
  createArtifact: "artifact:create",
  issueContentSession: "content-session:issue",
  manageAnyArtifact: "artifact:manage:any",
  publishAnyArtifact: "artifact:publish:any",
  readArtifacts: "artifact:read",
  manageProjects: "project:manage",
  writeArtifactData: "artifact-data:write",
  writeComments: "comment:write",
} as const;

/** One explicit capability granted to a principal. */
export type PrincipalCapability =
  (typeof principalCapabilities)[keyof typeof principalCapabilities];

/** Credentials that policy must tell apart from every other credential. */
export const principalCredentials = {
  applicationSession: "application-session",
} as const;

/** One credential that policy distinguishes. */
export type PrincipalCredential =
  (typeof principalCredentials)[keyof typeof principalCredentials];

/**
 * The principal of the local API token. An agent or a command on the computer
 * of the server uses it, for the person who owns this server.
 */
export const localApiTokenPrincipalId = "local-api-token";

/** A credential-independent identity used by every application operation. */
export interface Principal {
  readonly authorizedByPrincipalId: string | null;
  readonly capabilities: readonly PrincipalCapability[];
  /**
   * Present only when installation access verified an interactive browser
   * session for this principal. Managed API keys, OAuth or OIDC bearer
   * tokens, and installation tokens never set it, so its absence fails closed.
   */
  readonly credential?: PrincipalCredential;
  /** Name captured with every write this principal makes; never re-read later. */
  readonly displayName: string;
  readonly id: string;
  readonly installationId: string;
  readonly kind: PrincipalKind;
  readonly membershipRole: MembershipRole;
}

/** Determine whether a principal has an explicit capability. */
export function hasCapability(
  principal: Principal,
  capability: PrincipalCapability,
): boolean {
  return principal.capabilities.includes(capability);
}

/** Determine whether a person, an owner included, administers the installation. */
export function isHumanAdministrator(principal: Principal): boolean {
  return isDirectHumanPrincipal(principal) &&
    administersInstallation(principal.membershipRole);
}

/** Determine whether a person owns the installation. */
export function isHumanOwner(principal: Principal): boolean {
  return isDirectHumanPrincipal(principal) &&
    principal.membershipRole === membershipRoles.owner;
}

/** Determine whether a principal is a person acting without a delegated key. */
export function isDirectHumanPrincipal(principal: Principal): boolean {
  return principal.kind === principalKinds.human &&
    principal.authorizedByPrincipalId === null;
}

/** Determine whether a person authenticated through an interactive browser session. */
export function isInteractiveSessionPrincipal(principal: Principal): boolean {
  return isDirectHumanPrincipal(principal) &&
    principal.credential === principalCredentials.applicationSession;
}
