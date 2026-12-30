/** One workspace in the menu of a person. */
export interface WorkspaceChoice {
  /** If this is the workspace of the request. */
  readonly current: boolean;
  /** The address that enters the workspace without another login. */
  readonly enterUrl: string;
  readonly name: string;
  readonly title: string;
}

/** The workspaces that one person can enter. */
export interface WorkspaceChoices {
  /** The page with all workspaces, and with the form of a new one. */
  readonly accountUrl: string;
  readonly workspaces: readonly WorkspaceChoice[];
}

/**
 * What a workspace asks from the accounts of the workspace service. Each call
 * names the browser session of the person in this workspace.
 */
export interface WorkspaceAccess {
  readonly list: (sessionToken: string) => Promise<WorkspaceChoices>;
  /** End the login of this browser in the account and in each workspace. */
  readonly signOut: (sessionToken: string) => Promise<void>;
}
