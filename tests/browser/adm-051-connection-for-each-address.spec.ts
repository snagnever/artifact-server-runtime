import {AxeBuilder} from "@axe-core/playwright";
import {expect, type Page, test} from "@playwright/test";

import {
  type BrowserFixture,
  localLogin,
  openAdvanced,
  startBrowserFixture,
  stopBrowserFixture,
} from "./browser-fixture.js";

/** Open the page at an address that is not of this computer. The browser sends each request to the test server. */
async function openAt({context, server}: BrowserFixture, origin: string): Promise<Page> {
  const page = await context.newPage();
  await page.route(`${origin}/**`, async (route) => {
    const url = new URL(route.request().url());
    const response = await route.fetch({url: `${server.baseUrl}${url.pathname}${url.search}`});
    await route.fulfill({response});
  });
  const cookies = await context.cookies();
  await context.addCookies(cookies.map(({name, value}) => ({name, url: origin, value})));
  await page.goto(`${origin}/review/settings/mcp`);
  return page;
}

const stepsOf = (page: Page) => page.getByRole("list", {name: "Steps"});

test("ADM-051-B: two addresses have two names, and each app has a link, a command, or a text for the AI", async ({browser}) => {
  const fixture = await startBrowserFixture(browser);
  try {
    await localLogin(fixture);
    const page = await openAt(fixture, "https://acme.example.test");
    const steps = stepsOf(page);
    const choose = (name: string) => page.getByRole("radio", {exact: true, name}).check();

    await expect(page.getByRole("radio", {exact: true, name: "Claude"})).toBeChecked();
    const claude = new URL(await steps.getByRole("link", {name: "Open Claude"}).getAttribute("href") ?? "");
    expect(claude.searchParams.get("connectorName")).toBe("artifact-lib-acme");
    expect(claude.searchParams.get("connectorUrl")).toBe("https://acme.example.test/mcp");
    await expect(steps.getByText("List my artifacts in artifact-lib-acme.")).toBeVisible();

    await choose("Claude Code");
    await expect(steps).toContainText(
      "claude plugin install artifact-lib-acme --marketplace https://acme.example.test/marketplace.json",
    );
    await expect(steps).toContainText('claude mcp login "plugin:artifact-lib-acme:lib"');
    await expect(page.getByRole("textbox", {name: "connection prompt"}))
      .toHaveValue(/claude plugin install artifact-lib-acme .*\n.*Tell me to run .*claude mcp login/u);
    expect((await new AxeBuilder({page}).withTags(["wcag2a", "wcag2aa"]).analyze()).violations)
      .toEqual([]);

    await choose("Cursor");
    await expect(steps.getByRole("link", {name: "Open Cursor"}))
      .toHaveAttribute("href", /^cursor:\/\/anysphere\.cursor-deeplink\/mcp\/install\?.*name=artifact-lib-acme/u);
    await choose("VS Code");
    await expect(steps.getByRole("link", {name: "Open VS Code"}))
      .toHaveAttribute("href", /^vscode:mcp\/install\?/u);
    await choose("ChatGPT");
    await expect(steps).toContainText("Add custom MCP server");
    await expect(page.getByRole("textbox", {name: "connection prompt"})).toHaveCount(0);

    const other = await openAt(fixture, "https://globex.example.test");
    await other.getByRole("radio", {exact: true, name: "Codex"}).check();
    await expect(stepsOf(other)).toContainText(
      "codex mcp add artifact-lib-globex --url https://globex.example.test/mcp",
    );
    await openAdvanced(other.getByRole("main"));
    await expect(other.getByText(
      "claude mcp add --scope user --transport http artifact-lib-globex https://globex.example.test/mcp",
      {exact: true},
    )).toBeVisible();
  } finally {
    await stopBrowserFixture(fixture);
  }
});

test("ADM-051-F: a service on a name of this computer has the remote steps, and Claude has no link there", async ({browser}) => {
  const fixture = await startBrowserFixture(browser);
  try {
    await localLogin(fixture);
    const page = await openAt(fixture, "https://acme.artifactlib.localhost:8443");
    const steps = stepsOf(page);
    await expect(steps).toContainText("Add custom connector");
    await expect(steps.getByText("artifact-lib-acme-8443", {exact: true})).toBeVisible();
    await expect(steps.getByRole("link", {name: "Open Claude"})).toHaveCount(0);
    await page.getByRole("radio", {exact: true, name: "Codex"}).check();
    await expect(steps).toContainText("codex mcp login artifact-lib-acme-8443");
    await expect(page.getByRole("main")).not.toContainText(fixture.installation.apiToken);

    // The local server has no connection that ChatGPT can use, and its text has only local commands.
    await fixture.page.goto(`${fixture.server.baseUrl}/review/settings/mcp`);
    await expect(fixture.page.getByRole("radio", {exact: true, name: "ChatGPT"})).toHaveCount(0);
    await fixture.page.getByRole("radio", {exact: true, name: "Codex"}).check();
    await expect(fixture.page.getByRole("textbox", {name: "connection prompt"}))
      .toHaveValue(/artifactserver connect codex/u);
  } finally {
    await stopBrowserFixture(fixture);
  }
});
