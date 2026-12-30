import {randomUUID} from "node:crypto";

import {
  digestIdentitySecret,
  normalizeMemberEmail,
} from "../application/installation-access.js";
import type {WorkspaceInvitationAccess} from "../application/workspace-access.js";
import {
  AuthorizationDenied,
  IdentityConflict,
  IdentityNotFound,
} from "../core/errors.js";
import {
  type AssignedRole,
  isHumanAdministrator,
  isInteractiveSessionPrincipal,
  type Principal,
} from "../core/identity.js";
import {randomBase64Url} from "../core/random.js";
import {
  invitationLifetimeMilliseconds,
  type IssuedWorkspaceInvitation,
  maximumWaitingInvitations,
  type WorkspaceInvitation,
} from "../core/workspace-invitation.js";
import type {PostgresInvitationRepository} from
  "../storage/postgres-invitation-repository.js";

export interface WorkspaceInvitationsDependencies {
  readonly clock: {readonly now: () => Date};
  readonly installationId: string;
  readonly invitations: PostgresInvitationRepository;
  /** The address that a person opens to accept the invitation. */
  readonly invitationUrl: (secret: string) => string;
}

/** The invitations that the admins of one workspace send. */
export class WorkspaceInvitations implements WorkspaceInvitationAccess {
  readonly #dependencies: WorkspaceInvitationsDependencies;

  constructor(dependencies: WorkspaceInvitationsDependencies) {
    this.#dependencies = dependencies;
  }

  /**
   * Invite one address. The answer is the same for an address with an account
   * and without one, so an admin cannot search for accounts.
   */
  async create(principal: Principal, request: {
    readonly email: string;
    readonly role: AssignedRole;
  }): Promise<IssuedWorkspaceInvitation> {
    this.#requireAdministrator(principal);
    const email = normalizeMemberEmail(request.email);
    if (email === null) {
      throw new IdentityConflict({message: "A valid email address is required."});
    }
    const secret = randomBase64Url(32);
    const now = this.#dependencies.clock.now();
    const created = await this.#dependencies.invitations.create({
      email,
      expiresAt: new Date(now.getTime() + invitationLifetimeMilliseconds),
      id: `invitation_${randomUUID()}`,
      installationId: this.#dependencies.installationId,
      inviterId: principal.id,
      now,
      role: request.role,
      secretDigest: digestIdentitySecret(secret),
    });
    switch (created) {
      case "limit":
        throw new IdentityConflict({
          message: `A workspace has a maximum of ${maximumWaitingInvitations} invitations that wait for an answer.`,
        });
      case "member":
        throw new IdentityConflict({
          message: "This address is already in the list of people. Activate the person there if they have no access.",
        });
      case "not_allowed":
        throw administratorRequired();
    }
    return {invitation: created, url: this.#dependencies.invitationUrl(secret)};
  }

  list(principal: Principal): Promise<readonly WorkspaceInvitation[]> {
    this.#requireAdministrator(principal);
    return this.#dependencies.invitations.list(
      this.#dependencies.installationId,
      this.#dependencies.clock.now(),
    );
  }

  async cancel(principal: Principal, invitationId: string): Promise<void> {
    this.#requireAdministrator(principal);
    const cancelled = await this.#dependencies.invitations.cancel(
      this.#dependencies.installationId,
      invitationId,
    );
    if (!cancelled) {
      throw new IdentityNotFound({message: "This invitation does not exist any more."});
    }
  }

  /** Only a person with a login invites. A key of an agent does not. */
  #requireAdministrator(principal: Principal): void {
    if (
      principal.installationId !== this.#dependencies.installationId ||
      !isInteractiveSessionPrincipal(principal) ||
      !isHumanAdministrator(principal)
    ) {
      throw administratorRequired();
    }
  }
}

function administratorRequired(): AuthorizationDenied {
  return new AuthorizationDenied({
    message: "Only an admin or an owner with a login manages the invitations.",
  });
}
