import type {AssignedRole, Principal} from "../core/identity.js";
import type {PublicLinkReport} from "../core/public-link-report.js";
import type {
  IssuedWorkspaceInvitation,
  WorkspaceInvitation,
} from "../core/workspace-invitation.js";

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

/** The invitations of one workspace. Only an admin with a login uses them. */
export interface WorkspaceInvitationAccess {
  readonly cancel: (principal: Principal, invitationId: string) => Promise<void>;
  readonly create: (principal: Principal, request: {
    readonly email: string;
    readonly role: AssignedRole;
  }) => Promise<IssuedWorkspaceInvitation>;
  readonly list: (principal: Principal) => Promise<readonly WorkspaceInvitation[]>;
}

/** The reports of visitors. Only an admin with a login uses them. */
export interface WorkspaceReportAccess {
  readonly dismiss: (principal: Principal, reportId: string) => Promise<void>;
  readonly list: (principal: Principal) => Promise<readonly PublicLinkReport[]>;
}

/**
 * What a workspace asks from the accounts of the workspace service. Each call
 * names the browser session of the person in this workspace.
 */
export interface WorkspaceAccess {
  readonly invitations: WorkspaceInvitationAccess;
  readonly list: (sessionToken: string) => Promise<WorkspaceChoices>;
  readonly reports: WorkspaceReportAccess;
  /** The form with which a visitor reports one public page. */
  readonly reportUrl: (artifactId: string) => string;
  /** End the login of this browser in the account and in each workspace. */
  readonly signOut: (sessionToken: string) => Promise<void>;
}
