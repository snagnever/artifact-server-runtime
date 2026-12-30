import type {CredentialAccepted} from "../application/authentication.js";
import {randomUUID} from "node:crypto";

import {Effect} from "effect";

import {
  digestIdentitySecret,
  identitySecretsEqual,
  normalizeMemberEmail,
} from "../application/installation-access.js";
import type {InteractiveIdentityProvider} from
  "../application/interactive-login.js";
import {type Account, entryCodeLifetimeMilliseconds} from "../core/account.js";
import type {AccountDeletion} from "../core/account-deletion.js";
import {membershipRoles} from "../core/identity.js";
import {randomBase64Url} from "../core/random.js";
import {type Workspace, workspaceStatuses} from "../core/workspace.js";
import {
  AccountLoginConflict,
  type AccountLoginSession,
  type AccountMembership,
  type PostgresAccountRepository,
  type WorkspaceSession,
} from "../storage/postgres-account-repository.js";
import type {PostgresPersonDeletion} from
  "../storage/postgres-person-deletion.js";
import type {
  InvitationOffer,
  PostgresInvitationRepository,
} from "../storage/postgres-invitation-repository.js";
import {
  type PostgresWorkspaceCatalog,
  WorkspaceCatalogError,
} from "../storage/postgres-workspace-catalog.js";

export interface AccountServiceDependencies {
  readonly accounts: PostgresAccountRepository;
  readonly catalog: PostgresWorkspaceCatalog;
  readonly clock: {readonly now: () => Date};
  /** Learns the account of each accepted session, for the request limits. */
  readonly credentialAccepted?: CredentialAccepted | undefined;
  readonly invitations: PostgresInvitationRepository;
  /** The one login provider of the service, at the origin of the accounts. */
  readonly loginProvider: () => Promise<InteractiveIdentityProvider>;
  readonly people: PostgresPersonDeletion;
  readonly sessionLifetimeMilliseconds: number;
  /** Make this process forget the sessions and the keys that an account ended. */
  readonly credentialsEnded: (credentials: readonly WorkspaceSession[]) => Promise<void>;
}

/** What a login at the account host gives to the browser. */
export type AccountLogin =
  | {
    readonly expiresAt: Date;
    readonly kind: "signed_in";
    readonly returnTo: string;
    readonly token: string;
  }
  | {
    readonly email: string;
    readonly kind: "other_login" | "unverified";
  }
  | {readonly kind: "rejected"};

/** A new workspace, or the reason why the person must change the form. */
export type AccountWorkspaceCreation =
  | {readonly kind: "created"; readonly workspace: Workspace}
  | {
    readonly kind: "refused";
    readonly reason: WorkspaceCatalogError["reason"];
  };

const loginAttemptLifetimeMilliseconds = 10 * 60 * 1_000;

/** The accounts of the workspace service: one login for many workspaces. */
export class AccountService {
  readonly #dependencies: AccountServiceDependencies;

  constructor(dependencies: AccountServiceDependencies) {
    this.#dependencies = dependencies;
  }

  /** Start one login at the provider, and bind it to this browser. */
  async startLogin(
    returnTo: string,
    selectAccount: boolean,
  ): Promise<{readonly authorizationUrl: string; readonly handshake: string}> {
    const provider = await this.#dependencies.loginProvider();
    const authorization = await Effect.runPromise(provider.start({selectAccount}));
    const now = this.#dependencies.clock.now();
    await this.#dependencies.accounts.createLoginAttempt({
      codeVerifier: authorization.codeVerifier,
      createdAt: now.toISOString(),
      expiresAt: new Date(now.getTime() + loginAttemptLifetimeMilliseconds)
        .toISOString(),
      nonce: authorization.nonce,
      provider: provider.name,
      returnTo,
      stateDigest: digestIdentitySecret(authorization.state),
    });
    return {
      authorizationUrl: authorization.authorizationUrl,
      handshake: authorization.state,
    };
  }

  /** Complete one login. Only a verified address gets an account. */
  async completeLogin(command: {
    readonly code: string;
    readonly handshake: string | null;
    readonly state: string;
  }): Promise<AccountLogin> {
    const {accounts, clock} = this.#dependencies;
    if (
      command.handshake === null ||
      !identitySecretsEqual(command.handshake, command.state)
    ) {
      return {kind: "rejected"};
    }
    const provider = await this.#dependencies.loginProvider();
    const attempt = await accounts.takeLoginAttempt(
      digestIdentitySecret(command.state),
      provider.name,
      clock.now(),
    );
    if (attempt === null) return {kind: "rejected"};
    const identity = await Effect.runPromise(
      provider.complete(command.code, attempt.codeVerifier, attempt.nonce),
    );
    const email = normalizeMemberEmail(identity.email);
    // A provider that does not say that the address is verified is not enough:
    // the address gives access to each workspace that has it as a member.
    if (email === null || !identity.emailVerified || !identity.emailVerifiedAsserted) {
      return {email: identity.email, kind: "unverified"};
    }
    const now = clock.now();
    let account: Account;
    try {
      account = await accounts.signIn({
        account: {
          createdAt: now.toISOString(),
          displayName: identity.displayName,
          email,
          id: `account_${randomUUID()}`,
        },
        provider: identity.provider,
        subject: identity.subject,
      });
    } catch (cause) {
      if (cause instanceof AccountLoginConflict) return {email, kind: "other_login"};
      throw cause;
    }
    const token = randomBase64Url(32);
    const expiresAt = new Date(
      now.getTime() + this.#dependencies.sessionLifetimeMilliseconds,
    );
    await accounts.createSession({
      accountId: account.id,
      expiresAt,
      now,
      tokenDigest: digestIdentitySecret(token),
    });
    return {expiresAt, kind: "signed_in", returnTo: attempt.returnTo, token};
  }

  /** Read the account of the session cookie of this browser. */
  async authenticate(token: string | null): Promise<Account | null> {
    if (token === null) return null;
    const {accounts, clock, credentialAccepted} = this.#dependencies;
    const account = await accounts.findSessionAccount(
      digestIdentitySecret(token),
      clock.now(),
    );
    if (account !== null) credentialAccepted?.(token, account.id);
    return account;
  }

  /** End the session of this browser in the account and in each workspace. */
  signOut(token: string): Promise<void> {
    return this.#endLogin(digestIdentitySecret(token));
  }

  /** Read the account behind the session of this browser in one workspace. */
  async accountInWorkspace(
    installationId: string,
    sessionToken: string,
  ): Promise<Account | null> {
    const login = await this.#loginInWorkspace(installationId, sessionToken);
    return login === null ? null : login.account;
  }

  /** End the same sessions as {@link signOut}, from one workspace. */
  async signOutInWorkspace(
    installationId: string,
    sessionToken: string,
  ): Promise<void> {
    const login = await this.#loginInWorkspace(installationId, sessionToken);
    if (login !== null) await this.#endLogin(login.loginSession.tokenDigest);
  }

  #loginInWorkspace(
    installationId: string,
    sessionToken: string,
  ): Promise<AccountLoginSession | null> {
    return this.#dependencies.accounts.findWorkspaceSession({
      installationId,
      tokenDigest: digestIdentitySecret(sessionToken),
    }, this.#dependencies.clock.now());
  }

  async #endLogin(tokenDigest: string): Promise<void> {
    await this.#dependencies.credentialsEnded(
      await this.#dependencies.accounts.removeSession(tokenDigest),
    );
  }

  /** Read the workspaces that the account can enter. */
  memberships(account: Account): Promise<readonly AccountMembership[]> {
    return this.#dependencies.accounts.listMemberships(account);
  }

  /**
   * Give one code to enter one workspace. The answer is null for a workspace
   * without a membership and for a name that does not exist.
   */
  async enter(account: Account, request: {
    readonly codeChallenge: string;
    /** The session cookie of this browser at the account host. */
    readonly token: string;
    readonly workspaceName: string;
  }): Promise<{readonly code: string; readonly workspaceName: string} | null> {
    const membership = (await this.memberships(account)).find(({name}) =>
      name === request.workspaceName);
    if (membership === undefined) return null;
    const code = randomBase64Url(32);
    const now = this.#dependencies.clock.now();
    await this.#dependencies.accounts.createEntryCode({
      accountSessionDigest: digestIdentitySecret(request.token),
      codeChallenge: request.codeChallenge,
      codeDigest: digestIdentitySecret(code),
      expiresAt: new Date(now.getTime() + entryCodeLifetimeMilliseconds),
      installationId: membership.installationId,
      now,
    });
    return {code, workspaceName: membership.name};
  }

  /** Change one code for its account, in the workspace that asked for it. */
  redeem(
    installationId: string,
    code: string,
    codeChallenge: string,
  ): Promise<AccountLoginSession | null> {
    return this.#dependencies.accounts.takeEntryCode({
      codeChallenge,
      codeDigest: digestIdentitySecret(code),
      installationId,
      now: this.#dependencies.clock.now(),
    });
  }

  /** Read what one invitation offers. The caller compares its address. */
  findInvitation(secret: string): Promise<InvitationOffer | null> {
    return this.#dependencies.invitations.find(
      digestIdentitySecret(secret),
      this.#dependencies.clock.now(),
    );
  }

  /** Join the workspace of one invitation that names the address of the account. */
  acceptInvitation(
    account: Account,
    secret: string,
  ): Promise<InvitationOffer | null> {
    return this.#dependencies.invitations.accept({
      account,
      memberId: `member_${randomUUID()}`,
      now: this.#dependencies.clock.now(),
      secretDigest: digestIdentitySecret(secret),
    });
  }

  /** Read one workspace that the account owns. */
  async findOwnedWorkspace(
    account: Account,
    name: string,
  ): Promise<AccountMembership | null> {
    return (await this.memberships(account)).find((membership) =>
      membership.name === name && membership.role === membershipRoles.owner) ?? null;
  }

  /** Close one workspace that the account owns. Its data goes at a later time. */
  async removeWorkspace(account: Account, name: string): Promise<Workspace | null> {
    if (await this.findOwnedWorkspace(account, name) === null) return null;
    return this.#dependencies.catalog.changeStatus(
      name,
      workspaceStatuses.removed,
      this.#dependencies.clock.now(),
    );
  }

  /** Delete the account and its person from each workspace. */
  async deleteAccount(account: Account): Promise<AccountDeletion<WorkspaceSession>> {
    const deletion = await this.#dependencies.people.delete({
      email: account.email,
      now: this.#dependencies.clock.now(),
    });
    if (deletion.kind === "deleted") {
      await this.#dependencies.credentialsEnded(deletion.credentials);
    }
    return deletion;
  }

  /** Create one workspace with the account as its owner. */
  async createWorkspace(account: Account, form: {
    readonly name: string;
    readonly title: string;
  }): Promise<AccountWorkspaceCreation> {
    try {
      return {
        kind: "created",
        workspace: await this.#dependencies.catalog.create({
          founder: {account, memberId: `member_${randomUUID()}`},
          name: form.name,
          now: this.#dependencies.clock.now(),
          ownerEmail: account.email,
          title: form.title,
        }),
      };
    } catch (cause) {
      if (cause instanceof WorkspaceCatalogError) {
        return {kind: "refused", reason: cause.reason};
      }
      throw cause;
    }
  }
}
