import {readFile} from "node:fs/promises";

import {AxeBuilder} from "@axe-core/playwright";
import {expect, type Page, test} from "@playwright/test";
import {unzipSync} from "fflate";

import {
  localLogin,
  openAdvanced,
  startBrowserFixture,
  stopBrowserFixture,
  testInvocation,
} from "./browser-fixture.js";

const settings = "/review/settings/mcp";
const steps = (page: Page) => page.getByRole("list", {name: "Steps"});

test("ADM-048-B: Connect your AI gives the installer of Claude Desktop, and no step needs a terminal or a file", async ({browser}) => {
  const fixture = await startBrowserFixture(browser);
  const {installation, page, server} = fixture;
  try {
    await localLogin(fixture);
    await page.goto(`${server.baseUrl}${settings}`);
    await expect(page.getByRole("radio", {name: "Claude Desktop"})).toBeChecked();
    await expect(steps(page).getByRole("listitem")).toHaveCount(4);
    await expect(steps(page)).toContainText("Select Install, and confirm.");
    await expect(steps(page)).not.toContainText(/terminal|artifactserver|mcpServers/u);

    const link = steps(page).getByRole("link", {name: "Download the installer"});
    await link.focus();
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      page.keyboard.press("Enter"),
    ]);
    expect(download.suggestedFilename()).toBe("artifact-lib.mcpb");
    const files = unzipSync(new Uint8Array(await readFile(await download.path())));
    expect(Object.keys(files)).toContain("manifest.json");
    await expect(page).toHaveURL(`${server.baseUrl}${settings}`);

    // The way without the installer has the paths of this computer, so nobody looks for them.
    await openAdvanced(page.getByRole("main"));
    const configuration = page.getByText('"mcpServers"');
    await expect(configuration).toContainText(testInvocation.command);
    await expect(configuration).toContainText(installation.dataDirectory);
    expect((await new AxeBuilder({page}).withTags(["wcag2a", "wcag2aa"]).analyze()).violations)
      .toEqual([]);
  } finally {
    await stopBrowserFixture(fixture);
  }
});

test("ADM-048-F: a team server at a local address offers no installer, and a failed answer can be read again", async ({browser}) => {
  const fixture = await startBrowserFixture(browser, {installer: false});
  const {page, server} = fixture;
  try {
    await localLogin(fixture);
    let available = false;
    await page.route("**/api/v1/local-connection", async (route) => {
      if (available) await route.continue();
      else await route.abort();
    });
    await page.goto(`${server.baseUrl}${settings}`);
    await expect(page.getByText("Request failed")).toBeVisible();
    await expect(steps(page)).toHaveCount(0);
    // The other apps do not need the answer.
    await page.getByRole("radio", {name: "Claude Code"}).check();
    await expect(steps(page)).toContainText("artifactserver connect claude");
    await page.getByRole("radio", {name: "Claude Desktop"}).check();

    available = true;
    await page.getByRole("button", {name: "Try again"}).click();
    await expect(steps(page)).toContainText("Add custom connector");
    await expect(page.getByRole("link", {name: "Download the installer"})).toHaveCount(0);
    await openAdvanced(page.getByRole("main"));
    await expect(page.getByText('"mcpServers"')).toHaveCount(0);
  } finally {
    await stopBrowserFixture(fixture);
  }
});
