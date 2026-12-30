import {expect, type Browser, type BrowserContext, type Locator, type Page} from "@playwright/test";
import {z} from "zod";

import type {CliInvocation} from "../../src/cli/current-cli-invocation.js";
import {defaultDocumentLimits, type DocumentLimits} from "../../src/core/artifact-data.js";
import type {Clock} from "../../src/core/ports.js";
import {SystemClock} from "../../src/core/system.js";
import {signInAdministrator} from "../support/agent-dispatch.js";
import {insertMemberSession} from "../support/member-session.js";
import {
  createTestInstallation,
  removeTestInstallation,
  startTestServer,
  type RunningTestServer,
  type TestInstallation,
} from "../support/runtime-harness.js";

const memberEnvelopeSchema = z.object({member: z.object({id: z.string()})});

/** A program that no test starts. */
export const testInvocation: CliInvocation = {
  command: "/opt/artifact-server/node",
  prefixArguments: ["/opt/artifact-server/main.js"],
};

/** One browser test's own installation, server, and signed-in page. */
export interface BrowserFixture {
  readonly context: BrowserContext;
  readonly installation: TestInstallation;
  readonly page: Page;
  readonly server: RunningTestServer;
}

export async function startBrowserFixture(
  browser: Browser,
  {clock = new SystemClock(), documentLimits = defaultDocumentLimits, installer = true, ...options}: {
    readonly clock?: Clock;
    /** False is a server that no person starts for their own computer. */
    readonly installer?: boolean;
    readonly documentLimits?: DocumentLimits;
    readonly colorScheme?: "dark" | "light";
    readonly hasTouch?: boolean;
    readonly locale?: string;
    readonly timezoneId?: string;
  } = {},
): Promise<BrowserFixture> {
  const installation = await createTestInstallation();
  const server = await startTestServer(
    installation,
    installer ? {clock, documentLimits, localInvocation: testInvocation} : {clock, documentLimits},
  );
  // Review follows the device until a person chooses a theme.
  const context = await browser.newContext({colorScheme: "dark", ...options});
  const page = await context.newPage();
  return {context, installation, page, server};
}

export async function stopBrowserFixture(fixture: BrowserFixture): Promise<void> {
  await fixture.context.close();
  await fixture.server.stop();
  await removeTestInstallation(fixture.installation);
}

export async function localLogin(
  fixture: BrowserFixture,
  waitForApplication = true,
): Promise<void> {
  await fixture.page.goto(fixture.server.baseUrl);
  if (waitForApplication) {
    await expect(fixture.page.getByRole("link", {name: "Artifact Lib"})).toBeVisible();
    await expect(fixture.page).toHaveURL(/\/review\?project=prj_default/u);
  }
}

/** Replace the session of the browser with one of this member. */
export async function signInMember(
  {context, installation, server}: BrowserFixture,
  memberId: string,
): Promise<void> {
  const {csrf, session} = insertMemberSession(installation, memberId);
  const cookie = {sameSite: "Lax", url: server.baseUrl} as const;
  await context.addCookies([
    {...cookie, httpOnly: true, name: "artifact_session", value: session},
    {...cookie, httpOnly: false, name: "artifact_csrf", value: csrf},
  ]);
}

/** Admit one person as the local owner does, and answer their member ID. */
export async function admitMember(
  {installation, server}: BrowserFixture,
  displayName: string,
  role: "administrator" | "member",
): Promise<string> {
  const cookies = await signInAdministrator(server, installation);
  const response = await fetch(`${server.baseUrl}/api/v1/members`, {
    body: JSON.stringify({displayName, email: `${displayName.toLowerCase()}@example.test`, role}),
    headers: {
      "Content-Type": "application/json",
      Cookie: cookies.header,
      Origin: server.baseUrl,
      "Sec-Fetch-Mode": "cors",
      "Sec-Fetch-Site": "same-origin",
      "X-CSRF-Token": cookies.csrf,
    },
    method: "POST",
  });
  expect(response.status).toBe(201);
  return memberEnvelopeSchema.parse(await response.json()).member.id;
}

/** The list that fills the window when no artifact is open. */
export function libraryOf(page: Page): Locator {
  return page.getByRole("region", {name: "Artifact catalog"});
}

/** Open an artifact of the library, and show the list and the comments around it. */
export async function openInFrame(page: Page, name: RegExp | string): Promise<void> {
  await libraryOf(page).getByRole("button", {name}).first().click();
  await showFrame(page);
}

/** Give the page in full screen its frame, with the comments. The bar has no button for zero comments. */
export async function showFrame(page: Page): Promise<void> {
  await chooseInMore(page, "Details");
  const panel = page.getByRole("complementary", {name: "Artifact inspector"});
  await panel.getByRole("tab", {name: /^Comments/u}).click();
}

/** Select an item in the More menu of the full-screen view. */
export async function chooseInMore(page: Page, name: string): Promise<void> {
  await page.getByRole("toolbar", {name: "Artifact viewer controls"})
    .getByRole("button", {name: "More"}).click();
  await page.getByRole("dialog", {name: "Viewer options"}).getByRole("button", {name}).click();
}

/** Select an item in the More menu of the header, outside the full-screen view. */
export async function chooseInHeader(page: Page, name: string): Promise<void> {
  await openHeaderMenu(page);
  await page.getByRole("dialog", {name: "Viewer options"}).getByRole("button", {name}).click();
}

/** Open the More menu of the header, outside the full-screen view. */
export async function openHeaderMenu(page: Page): Promise<void> {
  await page.locator(".as-preview-header").getByRole("button", {exact: true, name: "More"}).click();
}

/** Open the Advanced section of a panel or of a popover. */
export async function openAdvanced(scope: Locator): Promise<void> {
  const toggle = scope.getByRole("button", {exact: true, name: "Advanced"});
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
}

/** Send one comment to an agent from the options of its card. */
export async function sendComment(card: Locator, agentName: string): Promise<void> {
  await card.getByRole("button", {name: "Comment options"}).click();
  await card.page().getByRole("dialog", {name: "Comment options"})
    .getByRole("button", {name: `Send this comment to ${agentName}`}).click();
}

/** Return to the tab. A visible catalog then reads its list again at once. */
export async function returnToTab(page: Page): Promise<void> {
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
}

/** Choose light or dark in the More menu of Review, or with the button of Settings. */
export async function chooseTheme(page: Page, name: "Auto" | "Dark" | "Light"): Promise<void> {
  const menu = new URL(page.url()).pathname.startsWith("/review/settings")
    ? page.getByRole("button", {exact: true, name: "Mode"})
    : page.locator(".as-preview-header").getByRole("button", {exact: true, name: "More"});
  await menu.click();
  await page.getByRole("radio", {name}).check();
  await menu.click();
  await expect(page.getByRole("radio", {name})).toHaveCount(0);
}

export async function closeTopDialog(page: Page): Promise<void> {
  await page.keyboard.press("Escape");
}

/** Everything this application is forbidden to keep in the browser. */
export async function browserStorage(page: Page): Promise<{
  readonly indexedDatabaseNames: readonly string[];
  readonly localStorageKeys: readonly string[];
  readonly sessionStorageKeys: readonly string[];
}> {
  return page.evaluate(async () => ({
    indexedDatabaseNames: (await indexedDB.databases())
      .map((database) => database.name)
      .filter((name): name is string => name !== undefined),
    // Browsers enumerate the same stored preferences in different orders.
    localStorageKeys: Object.keys(localStorage).toSorted(),
    sessionStorageKeys: Object.keys(sessionStorage),
  }));
}
