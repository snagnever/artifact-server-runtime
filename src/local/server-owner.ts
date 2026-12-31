import {Effect} from "effect";

import {normalizeMemberEmail} from "../application/installation-access.js";
import {IdentityRepositoryFailure} from "../core/errors.js";
import type {IdentityRepository} from "../core/identity-ports.js";

/** The adapters that tell who owns the server. */
export interface ServerOwnerAdapters {
  readonly bootstrapAdministratorEmail: string;
  readonly identityRepository: Pick<IdentityRepository, "findMember">;
  readonly installationId: string;
}

/** Build the check whether a member is the first administrator, who owns a local server. */
export function createServerOwnerCheck(
  {bootstrapAdministratorEmail, identityRepository, installationId}: ServerOwnerAdapters,
) {
  return (memberId: string): Effect.Effect<boolean, IdentityRepositoryFailure> =>
    Effect.tryPromise({
      try: async () => {
        const member = await identityRepository.findMember(installationId, memberId);
        return member?.email === normalizeMemberEmail(bootstrapAdministratorEmail);
      },
      catch: (cause) =>
        new IdentityRepositoryFailure({cause, operation: "findMember"}),
    });
}
