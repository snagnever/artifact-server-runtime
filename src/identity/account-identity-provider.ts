import {Effect} from "effect";

import type {InteractiveIdentityProvider} from
  "../application/interactive-login.js";
import {type Account, accountIdentityProviderName} from "../core/account.js";
import {IdentityProviderFailure, LoginAttemptRejected} from "../core/errors.js";
import type {LoginSession} from "../core/installation-identity.js";
import {randomBase64Url} from "../core/random.js";
import {pkceChallenge} from "./pkce.js";

/** The person of one code, and the login session that gave the code. */
export interface AccountEntry {
  readonly account: Account;
  readonly loginSession: LoginSession;
}

export interface AccountIdentityProviderConfig {
  /** The origin of the accounts, such as `https://account.example.com`. */
  readonly accountOrigin: string;
  /** Change one code for its account. A code works once, for one workspace. */
  readonly redeem: (
    code: string,
    codeChallenge: string,
  ) => Promise<AccountEntry | null>;
  readonly workspaceName: string;
}

/** The login of one workspace with the account of the workspace service. */
export function createAccountIdentityProvider(
  {accountOrigin, redeem, workspaceName}: AccountIdentityProviderConfig,
): InteractiveIdentityProvider {
  return {
    complete: Effect.fn("AccountIdentityProvider.complete")(
      function*(code: string, codeVerifier: string) {
        const entry = yield* Effect.tryPromise({
          catch: () => new IdentityProviderFailure({
            message: "The accounts are not available now.",
          }),
          try: async () => redeem(code, await pkceChallenge(codeVerifier)),
        });
        if (entry === null) {
          return yield* new LoginAttemptRejected({
            message: "This login code is not valid. Start the login again.",
          });
        }
        const {account, loginSession} = entry;
        return {
          displayName: account.displayName,
          email: account.email,
          emailVerified: true,
          emailVerifiedAsserted: true,
          groups: null,
          loginSession,
          provider: accountIdentityProviderName,
          subject: account.id,
        };
      },
    ),
    name: accountIdentityProviderName,
    start: Effect.fn("AccountIdentityProvider.start")(function*({selectAccount}) {
      const codeVerifier = randomBase64Url(32);
      const state = randomBase64Url(32);
      const codeChallenge = yield* Effect.promise(() => pkceChallenge(codeVerifier));
      const url = new URL("/enter", accountOrigin);
      url.searchParams.set("workspace", workspaceName);
      url.searchParams.set("state", state);
      url.searchParams.set("code_challenge", codeChallenge);
      if (selectAccount) url.searchParams.set("prompt", "select_account");
      return {
        authorizationUrl: url.toString(),
        codeVerifier,
        nonce: null,
        state,
      };
    }),
  };
}
