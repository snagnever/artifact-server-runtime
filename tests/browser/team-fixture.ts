import {type Browser, expect} from "@playwright/test";
import {Redacted} from "effect";
import {z} from "zod";

import {browserLoginKinds, privateTeamBrowserAccess} from "../../src/core/browser-access.js";
import {createOidcIdentityProvider} from "../../src/identity/oidc-identity-provider.js";
import {
  createTestInstallation,
  removeTestInstallation,
  reserveLoopbackPort,
  startTestServer,
} from "../support/runtime-harness.js";
import {startStubOidcProvider, type RunningStubOidcProvider} from "../support/stub-oidc-provider.js";
import type {BrowserFixture} from "./browser-fixture.js";

/** A server where each person signs in, with the provider that names them. */
export interface TeamFixture extends BrowserFixture {
  readonly provider: RunningStubOidcProvider;
}

const memberEnvelopeSchema = z.object({member: z.object({id: z.string()}).loose()});

/** Admit one person with the session of the browser, and answer their member ID. */
export async function admitToTeam(
  {context, server}: TeamFixture,
  displayName: string,
): Promise<string> {
  const csrf = (await context.cookies()).find(({name}) => name === "artifact_csrf")?.value ?? "";
  const response = await context.request.post(`${server.baseUrl}/api/v1/members`, {
    data: {displayName, email: `${displayName.toLowerCase()}@example.test`, role: "member"},
    headers: {
      Origin: server.baseUrl,
      "Sec-Fetch-Mode": "cors",
      "Sec-Fetch-Site": "same-origin",
      "X-CSRF-Token": csrf,
    },
  });
  expect(response.status()).toBe(201);
  return memberEnvelopeSchema.parse(await response.json()).member.id;
}

/** Start an installation for a team, with a browser without a session. */
export async function startTeamFixture(
  browser: Browser,
  options: {readonly locale?: string} = {},
): Promise<TeamFixture> {
  const installation = await createTestInstallation();
  const clientSecret = crypto.randomUUID();
  const provider = await startStubOidcProvider({clientSecret});
  provider.claims.emailVerified = true;
  const port = await reserveLoopbackPort();
  const applicationOrigin = `http://127.0.0.1:${port}`;
  const server = await startTestServer(installation, {
    applicationOrigin,
    browserAccess: privateTeamBrowserAccess(browserLoginKinds.oidc),
    interactiveIdentityProvider: createOidcIdentityProvider({
      applicationOrigin,
      clientId: provider.clientId,
      clientSecret: Redacted.make(clientSecret, {label: "oidc-client-secret"}),
      issuer: provider.issuer,
      scopes: "openid email profile",
    }),
    port,
  });
  const context = await browser.newContext({colorScheme: "light", ...options});
  const page = await context.newPage();
  return {context, installation, page, provider, server};
}

export async function stopTeamFixture(fixture: TeamFixture): Promise<void> {
  await fixture.context.close();
  await fixture.server.stop();
  await fixture.provider.stop();
  await removeTestInstallation(fixture.installation);
}
