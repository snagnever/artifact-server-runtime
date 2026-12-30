import {AxeBuilder} from "@axe-core/playwright";
import {expect, type Page, test} from "@playwright/test";
import {z} from "zod";

import {localLogin, startBrowserFixture, stopBrowserFixture} from "./browser-fixture.js";

const sessionSchema = z.object({capabilities: z.object({}).loose()}).loose();
const workspace = (name: string, title: string, current = false) => ({
  current,
  enterUrl: `https://${name}.example.com/auth/login?returnTo=/review`,
  name,
  title,
});

/** Answer as a workspace of the workspace service, which needs Postgres. */
async function serveWorkspaces(
  page: Page,
  workspaces: readonly ReturnType<typeof workspace>[],
): Promise<void> {
  await page.route("**/api/v1/session", async (route) => {
    const response = await route.fetch();
    if (!response.ok()) {
      await route.fulfill({response});
      return;
    }
    const session = sessionSchema.parse(await response.json());
    await route.fulfill({
      json: {...session, capabilities: {...session.capabilities, workspaces: true}},
      response,
    });
  });
  await page.route("**/api/v1/workspaces", (route) => route.fulfill({
    json: {accountUrl: "https://account.example.com/", workspaces},
  }));
}

test("the menu of workspaces names each one and links to its entrance", async ({browser}) => {
  const fixture = await startBrowserFixture(browser);
  const {page} = fixture;
  try {
    await serveWorkspaces(page, [
      workspace("acme", "Acme", true),
      workspace("research", "Research and a long name that does not fit in the bar"),
    ]);
    await localLogin(fixture);
    await page.getByRole("button", {name: "Current workspace: Acme"}).click();
    const list = page.getByRole("list", {name: "Workspaces"});
    await expect(list.getByRole("link")).toHaveCount(2);
    await expect(list.getByRole("link", {name: "Acme"})).toHaveAttribute("aria-current", "true");
    await expect(list.getByRole("link", {name: /^Research/u}))
      .toHaveAttribute("href", "https://research.example.com/auth/login?returnTo=/review");
    await expect(page.getByRole("link", {name: "All workspaces"}))
      .toHaveAttribute("href", "https://account.example.com/");
    const {violations} = await new AxeBuilder({page}).withTags(["wcag2a", "wcag2aa"]).analyze();
    expect(violations).toEqual([]);
  } finally {
    await stopBrowserFixture(fixture);
  }
});

test("a person with one workspace and a standalone installation have no menu of workspaces", async ({browser}) => {
  const fixture = await startBrowserFixture(browser);
  const {page} = fixture;
  try {
    const asked: string[] = [];
    page.on("request", (request) => {
      if (request.url().endsWith("/api/v1/workspaces")) asked.push(request.url());
    });
    await localLogin(fixture);
    await expect(page.getByText("Artifact Lib", {exact: true})).toBeVisible();
    expect(asked).toEqual([]);

    await serveWorkspaces(page, [workspace("acme", "Acme", true)]);
    const answered = page.waitForResponse("**/api/v1/workspaces");
    await page.reload();
    await answered;
    await expect(page.getByText("Artifact Lib", {exact: true})).toBeVisible();
    await expect(page.getByRole("button", {name: /^Current workspace/u})).toHaveCount(0);
  } finally {
    await stopBrowserFixture(fixture);
  }
});
