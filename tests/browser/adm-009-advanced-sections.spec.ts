import {expect, test} from "@playwright/test";

import {currentReviewLink, exactReviewLink} from "../support/publishing.js";
import {
  openAdvanced,
  openHeaderMenu,
  returnToTab,
  startBrowserFixture,
  stopBrowserFixture,
} from "./browser-fixture.js";
import {htmlFile, publishFiles} from "./review-files-fixture.js";

function workspace(link: string): string {
  const url = new URL(link);
  url.searchParams.delete("view");
  return url.href;
}

test("ADM-009-B: technical items wait in one stored Advanced section, controls with no choice are absent, and the catalog updates itself", async ({browser}) => {
  const fixture = await startBrowserFixture(browser);
  const {page} = fixture;
  try {
    const guide = await publishFiles(fixture, [htmlFile("index.html", "Guide")]);
    await page.goto(workspace(currentReviewLink(guide)));
    const rail = page.getByRole("complementary", {name: "Artifact catalog"});
    await expect(rail.getByRole("button", {name: /Field guide/u})).toHaveAttribute("aria-current", "true");

    // One project, one file, and the current version give no choice.
    await expect(rail.getByText("Artifact Lib", {exact: true})).toBeVisible();
    await expect(page.getByRole("button", {name: /Current project/u})).toHaveCount(0);
    await expect(page.getByRole("heading", {name: "Files"})).toHaveCount(0);
    await expect(page.getByRole("button", {name: /View history for v/u})).toHaveCount(0);
    await openHeaderMenu(page);
    const menu = page.getByRole("dialog", {name: "Viewer options"});
    await expect(menu.getByRole("link", {name: "Download file"})).toBeVisible();
    await expect(menu.getByRole("button", {name: "Open without the bar"})).toBeVisible();
    await expect(menu.getByRole("button", {name: "View files"})).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(menu).toHaveCount(0);

    await page.getByRole("tab", {name: "Details"}).click();
    const details = page.getByRole("tabpanel", {name: "Details"});
    await expect(details.getByText("Entry file")).toHaveCount(0);
    await expect(details.getByText("Artifact ID")).toHaveCount(0);
    await openAdvanced(details);
    await expect(details.getByText("Entry file")).toBeVisible();
    await expect(details.getByRole("heading", {name: "Tags"})).toBeVisible();
    await expect(details.getByText("Artifact ID")).toBeVisible();

    // The browser keeps the choice for each screen.
    await page.reload();
    await page.getByRole("tab", {name: "Details"}).click();
    await expect(details.getByRole("heading", {name: "Artifact activity"})).toBeVisible();
    await rail.getByRole("button", {name: /Filter artifacts/u}).click();
    const filters = page.getByRole("dialog", {name: "Filter artifacts"});
    await expect(filters.getByRole("radio", {name: "With comments"})).toBeVisible();
    await filters.getByRole("button", {exact: true, name: "Advanced"}).click();
    await expect(filters.getByRole("radio")).toHaveCount(0);
    await page.keyboard.press("Escape");
    await page.getByRole("tab", {name: /^Comments/u}).click();
    await page.getByRole("tab", {name: "Details"}).click();
    await expect(details.getByText("Entry file")).toHaveCount(0);

    // A different client publishes. The open artifact does not change.
    const address = page.url();
    await publishFiles(fixture, [htmlFile("index.html", "New"), htmlFile("two.html", "Two")], {name: "New report"});
    await returnToTab(page);
    const added = rail.getByRole("button", {name: /New report/u});
    await expect(added).toBeVisible();
    await expect(page).toHaveURL(address);
    await added.click();
    await expect(details.getByRole("heading", {name: "Files"})).toBeVisible();
  } finally {
    await stopBrowserFixture(fixture);
  }
});

test("ADM-009-F: safety items stay outside Advanced, an active filter opens it, and a failed update or refused storage changes nothing", async ({browser}) => {
  const fixture = await startBrowserFixture(browser);
  const {page} = fixture;
  try {
    const first = await publishFiles(fixture, [htmlFile("index.html", "Early")]);
    await publishFiles(fixture, [htmlFile("index.html", "Late")], {previous: first});
    await page.addInitScript(() => {
      if (window !== window.top) return;
      Object.defineProperty(window, "localStorage", {
        get() { throw new DOMException("Site data unavailable", "SecurityError"); },
      });
    });
    await page.goto(workspace(exactReviewLink(first)));
    await expect(page.getByRole("button", {name: "View history for v1, past version"})).toBeVisible();
    await page.getByRole("tab", {name: "Details"}).click();
    const details = page.getByRole("tabpanel", {name: "Details"});
    await expect(details.getByRole("button", {name: "Advanced"})).toHaveAttribute("aria-expanded", "false");
    await expect(details.getByText("Who can open it")).toBeVisible();
    await expect(details.getByRole("button", {name: "Delete artifact"})).toBeVisible();
    await openAdvanced(details);
    await expect(details.getByText("Entry file")).toBeVisible();

    const rail = page.getByRole("complementary", {name: "Artifact catalog"});
    const filter = rail.getByRole("button", {name: /Filter artifacts/u});
    const filters = page.getByRole("dialog", {name: "Filter artifacts"});
    await filter.click();
    await openAdvanced(filters);
    await filters.getByRole("radio", {name: "No comments"}).check();
    await page.keyboard.press("Escape");
    await expect(filters).toHaveCount(0);
    await filter.click();
    await expect(filters.getByRole("radio", {name: "No comments"})).toBeChecked();
    await page.keyboard.press("Escape");

    const row = rail.getByRole("button", {name: /Field guide/u});
    await expect(row).toBeVisible();
    await page.route("**/api/v1/artifacts?*", (route) => route.fulfill({
      json: {error: {code: "RETRY", message: "Catalog connection lost."}}, status: 503,
    }));
    const failed = page.waitForResponse((response) => response.status() === 503);
    await returnToTab(page);
    await failed;
    await expect(row).toBeVisible();
    await expect(rail.getByRole("alert")).toHaveCount(0);
  } finally {
    await stopBrowserFixture(fixture);
  }
});
