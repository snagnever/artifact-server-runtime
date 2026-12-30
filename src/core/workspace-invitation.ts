import type {AssignedRole} from "./identity.js";

/** How long a person can accept an invitation. */
export const invitationLifetimeMilliseconds = 7 * 24 * 60 * 60 * 1_000;

/** How many invitations can wait in one workspace. */
export const maximumWaitingInvitations = 100;

/** One address that can join a workspace once. It never has its secret. */
export interface WorkspaceInvitation {
  readonly createdAt: string;
  /** In the form of a member email. */
  readonly email: string;
  readonly expiresAt: string;
  readonly id: string;
  /** The name of the person who sent it. */
  readonly invitedBy: string;
  readonly role: AssignedRole;
}

/** A new invitation. Only this answer has the address with the secret. */
export interface IssuedWorkspaceInvitation {
  readonly invitation: WorkspaceInvitation;
  readonly url: string;
}
