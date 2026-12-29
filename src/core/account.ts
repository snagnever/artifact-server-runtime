/** The login of one person in the workspace service, above the workspaces. */
export interface Account {
  readonly createdAt: string;
  readonly displayName: string;
  /** The verified address, in the form of {@link normalizeMemberEmail}. */
  readonly email: string;
  readonly id: string;
}

/** The host of the accounts below the origin of the workspaces. */
export const accountHostName = "account";

/** The provider name of an account in the workspaces that it belongs to. */
export const accountIdentityProviderName = "account";

/** How many workspaces one account can create by itself. */
export const maximumCreatedWorkspaces = 5;

/** The lifetime of the code that takes a person from the account to a workspace. */
export const entryCodeLifetimeMilliseconds = 60_000;
