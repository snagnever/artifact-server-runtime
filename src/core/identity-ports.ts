import type {
  ApplicationSession,
  InstallationMember,
  LoginAttempt,
  ManagedApiKey,
  StoredManagedApiKey,
} from "./installation-identity.js";

/** Values persisted when admitting one installation member. */
export interface AdmitMemberRecord {
  readonly createdAt: string;
  readonly displayName: string;
  readonly email: string;
  readonly id: string;
  readonly installationId: string;
  readonly role: InstallationMember["role"];
}

/** Values persisted when binding one external identity to a member. */
export interface BindExternalIdentityRecord {
  readonly boundAt: string;
  readonly email: string;
  readonly memberId: string;
  readonly provider: string;
  readonly subject: string;
}

/** Values persisted when creating one browser application session. */
export interface CreateApplicationSessionRecord {
  /** Only a workspace of the hosted service has it, so only Postgres stores it. */
  readonly accountSessionDigest?: string;
  readonly createdAt: string;
  readonly csrfDigest: string;
  readonly expiresAt: string;
  readonly id: string;
  readonly installationId: string;
  readonly memberId: string;
  readonly tokenDigest: string;
}

/** Persistent identity operations required by the Node application composition. */
export interface IdentityRepository {
  /** `mayChangeOwners` lets the caller give access back to an owner. */
  activateMember(
    installationId: string,
    memberId: string,
    updatedAt: string,
    mayChangeOwners: boolean,
  ): Promise<InstallationMember>;
  admitMember(command: AdmitMemberRecord): Promise<InstallationMember>;
  bindExternalIdentity(command: BindExternalIdentityRecord): Promise<void>;
  consumeLoginAttempt(
    stateDigest: string,
    provider: string,
    consumedAt: string,
  ): Promise<LoginAttempt>;
  createApiKey(key: StoredManagedApiKey): Promise<ManagedApiKey>;
  createApplicationSession(
    command: CreateApplicationSessionRecord,
  ): Promise<ApplicationSession>;
  createLoginAttempt(attempt: LoginAttempt): Promise<void>;
  /** Refuse to leave the installation without an active owner. */
  deactivateMember(
    installationId: string,
    memberId: string,
    updatedAt: string,
    mayChangeOwners: boolean,
  ): Promise<InstallationMember>;
  findActiveMemberByEmail(
    installationId: string,
    email: string,
  ): Promise<InstallationMember | null>;
  findActiveMemberByExternalIdentity(
    installationId: string,
    provider: string,
    subject: string,
  ): Promise<InstallationMember | null>;
  findApiKey(
    installationId: string,
    keyId: string,
  ): Promise<StoredManagedApiKey | null>;
  findApplicationSession(
    installationId: string,
    tokenDigest: string,
    requestTime: string,
  ): Promise<ApplicationSession | null>;
  findMember(
    installationId: string,
    memberId: string,
  ): Promise<InstallationMember | null>;
  /** Find an admitted email, including inactive members. */
  findMemberByEmail(
    installationId: string,
    email: string,
  ): Promise<InstallationMember | null>;
  /** Find a bound subject, including inactive members. */
  findMemberByExternalIdentity(
    installationId: string,
    provider: string,
    subject: string,
  ): Promise<InstallationMember | null>;
  hasMembers(installationId: string): Promise<boolean>;
  listApiKeys(installationId: string): Promise<readonly ManagedApiKey[]>;
  listMembers(installationId: string): Promise<readonly InstallationMember[]>;
  /** The members who signed in one time or more, through a provider or a session. */
  listSignedInMemberIds(installationId: string): Promise<readonly string[]>;
  revokeApiKey(
    installationId: string,
    keyId: string,
    revokedAt: string,
  ): Promise<ManagedApiKey>;
  revokeApplicationSession(
    installationId: string,
    tokenDigest: string,
    revokedAt: string,
  ): Promise<void>;
  rotateApiKey(
    installationId: string,
    previousKeyId: string,
    replacement: StoredManagedApiKey,
    revokedAt: string,
  ): Promise<ManagedApiKey>;
  updateMemberDisplayName(
    installationId: string,
    memberId: string,
    displayName: string,
    updatedAt: string,
  ): Promise<InstallationMember>;
  /** Refuse to leave the installation without an active owner. */
  updateMemberRole(
    installationId: string,
    memberId: string,
    role: InstallationMember["role"],
    updatedAt: string,
    mayChangeOwners: boolean,
  ): Promise<InstallationMember>;
}

/** Atomic first-key operation required by private-team composition roots. */
export interface BootstrapManagedApiKeyRepository extends IdentityRepository {
  /** Return the same key, or create it only while the installation has no identity state. */
  initializeBootstrapApiKey(
    key: StoredManagedApiKey,
  ): Promise<StoredManagedApiKey>;
}
