import {expect, test} from "@playwright/test";

import {currentReviewLink} from "../support/publishing.js";
import {
  type BrowserFixture,
  startBrowserFixture,
  stopBrowserFixture,
} from "./browser-fixture.js";
import {htmlFile, publishFiles} from "./review-files-fixture.js";

let fixture: BrowserFixture;

test.beforeEach(async ({browser}) => {
  fixture = await startBrowserFixture(browser);
});

test.afterEach(async () => stopBrowserFixture(fixture));

test("AGT-006: a person makes a folder, moves and pins an artifact, and filters the catalog in Review", async () => {
  const {page} = fixture;
  const guide = await publishFiles(fixture, [htmlFile("index.html", "Guide")]);
  await publishFiles(fixture, [htmlFile("index.html", "Other")], {name: "Other"});
  const url = new URL(currentReviewLink(guide));
  url.searchParams.delete("view");
  await page.goto(url.href);
  const rail = page.getByRole("complementary", {name: "Artifact catalog"});
  const rows = rail.locator(".as-catalog__list").getByRole("button");
  await expect(rows).toHaveCount(2);
  await page.getByRole("tab", {name: "Details"}).click();

  await page.getByRole("button", {name: "Manage folders"}).click();
  const dialog = page.getByRole("dialog", {name: "Folders"});
  await dialog.getByLabel("New folder name").fill("Field work");
  await dialog.getByRole("button", {name: "Create"}).click();
  await expect(dialog.getByLabel("Name of folder Field work")).toBeVisible();
  await dialog.getByLabel("New folder name").fill("field WORK");
  await dialog.getByRole("button", {name: "Create"}).click();
  await expect(dialog.getByRole("alert")).toBeVisible();
  await dialog.getByLabel("Name of folder Field work").fill("Coast");
  await dialog.getByRole("button", {name: "Rename folder Field work"}).click();
  await expect(dialog.getByLabel("Name of folder Coast")).toBeVisible();
  await dialog.getByRole("button", {name: "Done"}).click();

  const folder = page.getByLabel("Folder", {exact: true});
  await folder.selectOption({label: "Coast"});
  await expect(folder).toBeEnabled();
  await page.getByRole("button", {name: "Pin for me"}).click();
  await expect(page.getByRole("button", {name: "Unpin"})).toHaveAttribute("aria-pressed", "true");
  await expect(rail.getByRole("button", {name: /Pinned by you/u})).toHaveCount(1);

  await rail.getByRole("button", {name: /Filter/u}).first().click();
  await page.getByLabel("Filter by folder").selectOption({label: "Coast (1)"});
  await page.getByLabel("Only my pinned artifacts").check();
  await page.keyboard.press("Escape");
  await expect(rows).toHaveCount(1);
  await expect(rail.getByRole("button", {name: "Folder: Coast"})).toBeVisible();

  // Deletion of the folder keeps the artifact and removes the filter.
  await page.getByRole("button", {name: "Manage folders"}).click();
  await dialog.getByRole("button", {name: "Delete folder Coast"}).click();
  await dialog.getByRole("button", {name: /Confirm: delete folder Coast/u}).click();
  await expect(dialog.getByLabel("Name of folder Coast")).toHaveCount(0);
  await dialog.getByRole("button", {name: "Done"}).click();
  await expect(folder.locator("option:checked")).toHaveText("No folder");
  await expect(rail.getByRole("button", {name: "Folder: Coast"})).toHaveCount(0);
  await expect(rows).toHaveCount(1);
});
