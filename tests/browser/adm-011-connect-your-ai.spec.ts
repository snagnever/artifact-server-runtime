import {AxeBuilder} from "@axe-core/playwright";
import {expect, test} from "@playwright/test";

import {currentReviewLink} from "../support/publishing.js";
import {
  localLogin,
  openAdvanced,
  startBrowserFixture,
  stopBrowserFixture,
} from "./browser-fixture.js";
import {htmlFile, publishFiles} from "./review-files-fixture.js";

test("ADM-011-B: Settings opens the steps for one AI app, and Help has the shortcuts and the links", async ({browser}) => {
  const fixture = await startBrowserFixture(browser);
  const {page, server} = fixture;
  try {
    await publishFiles(fixture, [htmlFile("index.html", "Guide")]);
    await localLogin(fixture);
    await page.getByRole("link", {name: "Open settings"}).click();
    const navigation = page.getByRole("navigation", {name: "Settings"});
    await navigation.getByRole("link", {name: "Connect your AI"}).click();
    await expect(page.getByRole("heading", {level: 1, name: "Connect your AI"})).toBeVisible();
    await expect(navigation.getByRole("link")).toHaveText([
      "Overview", "Connect your AI", "People", "Shared links", "Appearance", "Statistics", "Projects",
      "Help", "API keys", "WebMCP",
    ]);
    await expect(navigation.getByRole("link", {name: "Connect your AI"}))
      .toHaveAttribute("aria-current", "page");

    const steps = page.getByRole("list", {name: "Steps"});
    const command = async (app: string, text: string): Promise<void> => {
      await page.getByRole("radio", {exact: true, name: app}).check();
      await expect(steps.getByText(text, {exact: true})).toBeVisible();
    };
    await expect(page.getByRole("radio", {name: "Claude Desktop"})).toBeChecked();
    await expect(steps).toContainText("Edit Config");
    await command("Claude Code", "artifactserver connect claude");
    await command("Codex", "artifactserver connect codex");
    await command("OpenCode", "opencode mcp add artifact-server -- artifactserver mcp");
    await command("Cursor", "artifactserver connect cursor");
    await command("VS Code", "artifactserver connect vscode");
    await expect(steps).toContainText("List my artifacts in Artifact Server.");

    // The items for a technical person wait in Advanced.
    await expect(page.getByText(`${server.baseUrl}/mcp`, {exact: true})).toHaveCount(0);
    await openAdvanced(page.getByRole("main"));
    await expect(page.getByText(`${server.baseUrl}/mcp`, {exact: true})).toBeVisible();
    await expect(page.getByText("artifactserver doctor", {exact: true})).toBeVisible();
    expect((await new AxeBuilder({page}).withTags(["wcag2a", "wcag2aa"]).analyze()).violations)
      .toEqual([]);

    await navigation.getByRole("link", {name: "Help"}).click();
    await expect(page.getByRole("link", {name: "Guides"}))
      .toHaveAttribute("href", "https://github.com/snagnever/artifactlib/tree/main/docs");
    await expect(page.getByText("Previous artifact")).toBeVisible();
    expect((await new AxeBuilder({page}).withTags(["wcag2a", "wcag2aa"]).analyze()).violations)
      .toEqual([]);
  } finally {
    await stopBrowserFixture(fixture);
  }
});

test("ADM-011-F: a server on a different computer shows its address and not a local command, and Comments without a connected AI has a link and no send control", async ({browser}) => {
  const fixture = await startBrowserFixture(browser);
  const {page, server} = fixture;
  try {
    const guide = await publishFiles(fixture, [htmlFile("index.html", "Guide")]);
    await page.goto(currentReviewLink(guide).replace("view=focus", "view="));
    await page.getByRole("tab", {name: "Comments"}).click();
    // With no open comment there is nothing to send, so there is no link.
    await expect(page.getByRole("link", {name: "Connect your AI"})).toHaveCount(0);
    await page.getByRole("button", {name: "Add a comment"}).click();
    await page.getByRole("textbox", {name: "Add a comment"}).fill("Check the date");
    await page.getByRole("button", {name: "Post comment"}).click();
    await expect(page.getByRole("article")).toContainText("Check the date");
    await expect(page.getByRole("button", {name: /^Send/u})).toHaveCount(0);
    await page.getByRole("link", {name: "Connect your AI"}).click();
    await expect(page).toHaveURL(`${server.baseUrl}/review/settings/mcp`);

    // The browser reaches the same server by a name that is not of this computer.
    const remote = await fixture.context.newPage();
    const origin = "https://artifacts.example.test";
    await remote.route(`${origin}/**`, async (route) => {
      const url = new URL(route.request().url());
      const response = await route.fetch({url: `${server.baseUrl}${url.pathname}${url.search}`});
      await route.fulfill({response});
    });
    const cookies = await fixture.context.cookies();
    await fixture.context.addCookies(cookies.map(({name, value}) => ({name, url: origin, value})));
    await remote.goto(`${origin}/review/settings/mcp`);
    const steps = remote.getByRole("list", {name: "Steps"});
    await expect(steps.getByRole("link", {name: "Open Claude"})).toBeVisible();
    await remote.getByRole("radio", {name: "ChatGPT"}).check();
    await expect(steps.getByText(`${origin}/mcp`, {exact: true})).toBeVisible();
    await remote.getByRole("radio", {name: "Claude Code"}).check();
    await expect(steps).toContainText(`--marketplace ${origin}/marketplace.json`);
    await expect(steps).not.toContainText("artifactserver connect");
    await expect(remote.getByRole("link", {name: "Issue an API key"})).toBeVisible();
  } finally {
    await stopBrowserFixture(fixture);
  }
});
