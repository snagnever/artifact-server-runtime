import {AxeBuilder} from "@axe-core/playwright";
import {expect, type Page, test} from "@playwright/test";

import {currentReviewLink, type PublishResponse, publishNew} from "../support/publishing.js";
import {
  admitMember,
  type BrowserFixture,
  chooseInMore,
  localLogin,
  signInMember,
  startBrowserFixture,
  stopBrowserFixture,
} from "./browser-fixture.js";
import {createThreadOverApi} from "./comment-api.js";

const barOf = (page: Page) => page.getByRole("toolbar", {name: "Artifact viewer controls"});
const shareOf = (page: Page) => page.getByRole("dialog", {name: "Share artifact"});
const accessOf = (page: Page, access: string) =>
  barOf(page).getByRole("button", {name: `Who can open it: ${access}`});
const nameField = (page: Page) => page.getByRole("textbox", {name: "Name of the artifact"});

test.describe("The name and the access in the bar", () => {
  let fixture: BrowserFixture;
  let guide: PublishResponse;

  test.beforeEach(async ({browser}) => {
    fixture = await startBrowserFixture(browser);
    await localLogin(fixture);
    guide = (await publishNew(fixture.server, fixture.installation, {
      accessSetting: "account_required",
      content: "<!doctype html><html lang=\"en\"><title>Guide</title><h1>Harbor</h1></html>",
      idempotencyKey: "name-and-access-in-the-bar",
      name: "Harbor guide",
    })).body;
    await fixture.page.goto(currentReviewLink(guide));
    await expect(barOf(fixture.page)).toBeVisible();
  });

  test.afterEach(async () => stopBrowserFixture(fixture));

  test("ADM-023-B: the icon of the access opens its choice, and the bar shows the new level", async () => {
    const {page} = fixture;
    const icon = accessOf(page, "Project");
    const iconBox = await icon.boundingBox();
    await icon.click();
    const choice = shareOf(page).getByRole("combobox", {name: "Who can open it"});
    await expect(choice).toBeFocused();
    const shareBox = await shareOf(page).boundingBox();
    expect(Math.abs((iconBox?.x ?? 0) - (shareBox?.x ?? 1_000))).toBeLessThan(12);
    await page.keyboard.press("Escape");
    await expect(shareOf(page)).toHaveCount(0);
    await expect(icon).toBeFocused();

    await icon.click();
    await choice.selectOption("public_link");
    await shareOf(page).getByRole("button", {name: "Save and copy link"}).click();
    await expect(shareOf(page)).toContainText("Saved.");
    await page.keyboard.press("Escape");
    await expect(accessOf(page, "Public")).toBeVisible();

    // The header of the framed page has the same button.
    await chooseInMore(page, "Details");
    await page.locator(".as-preview-header").getByRole("button", {name: "Who can open it: Public"}).click();
    await expect(choice).toBeFocused();
    await page.keyboard.press("Escape");
    await page.getByRole("button", {exact: true, name: "Full screen"}).click();
    await expect(accessOf(page, "Public")).toBeVisible();
    const {violations} = await new AxeBuilder({page}).include(".as-focus-controls")
      .withTags(["wcag2a", "wcag2aa", "wcag22aa"]).analyze();
    expect(violations).toEqual([]);
  });

  test("ADM-023-B: a click on the name changes it, and the list, the tab, and a reload have the new name", async () => {
    const {page} = fixture;
    await barOf(page).getByRole("button", {name: "Harbor guide"}).click();
    await expect(nameField(page)).toBeFocused();
    await expect(nameField(page)).toHaveValue("Harbor guide");
    // The field has the complete name selected, and its keys do not control Review.
    await page.keyboard.type("Off [chart]");
    await expect(nameField(page)).toHaveValue("Off [chart]");
    await page.keyboard.press("Enter");
    const name = barOf(page).getByRole("button", {name: "Off [chart]"});
    await expect(name).toBeFocused();
    await expect(page).toHaveTitle(/^Off \[chart\]/u);

    // A click at another place saves too.
    await chooseInMore(page, "Details");
    const header = page.locator(".as-preview-header");
    await header.getByRole("button", {name: "Off [chart]"}).click();
    await nameField(page).fill("  Tide chart ");
    await page.getByRole("tab", {name: "Details"}).click();
    await expect(header.getByRole("heading", {level: 1})).toHaveText("Tide chart");
    await expect(page.getByRole("complementary", {name: "Artifact catalog"})
      .getByRole("button", {name: /^Tide chart/u})).toBeVisible();
    await page.reload();
    await expect(header.getByRole("heading", {level: 1})).toHaveText("Tide chart");
  });

  test("ADM-023-B: the bar has a number of comments only when a comment is open", async () => {
    const {page} = fixture;
    await expect(barOf(page).getByRole("button", {name: "Add comment"})).toBeVisible();
    await expect(barOf(page).getByRole("button", {name: /^Comments/u})).toHaveCount(0);
    await expect(barOf(page)).not.toContainText("0");
    // Without the button, the key opens the empty list, and the focus returns to the bar.
    await page.locator(".as-preview-panel").focus();
    await page.keyboard.press("]");
    await expect(page.getByRole("region", {exact: true, name: "Comments"})).toBeVisible();
    await page.keyboard.press("]");
    await expect(page.getByRole("region", {exact: true, name: "Comments"})).toHaveCount(0);
    await expect(barOf(page).getByRole("button", {name: "More"})).toBeFocused();
    await createThreadOverApi(fixture, {
      artifactId: guide.artifact.id, body: "Add a map.", idempotencyKey: "a-comment-for-the-bar", versionId: guide.version.id,
    });
    await page.reload();
    await expect(barOf(page).getByRole("button", {name: "Comments 1 open"})).toHaveText("1");
  });

  test("ADM-023-F: Escape, an empty name, and a refused name keep the old name", async () => {
    const {page} = fixture;
    const name = barOf(page).getByRole("button", {name: "Harbor guide"});
    await name.click();
    await nameField(page).fill("Other");
    await page.keyboard.press("Escape");
    await expect(name).toBeFocused();
    await expect(barOf(page)).toBeVisible();
    await name.click();
    await nameField(page).fill("   ");
    await page.keyboard.press("Enter");
    await expect(name).toBeFocused();

    await page.route("**/name?*", async (route) => route.abort());
    await name.click();
    await nameField(page).fill("Tide chart");
    await page.keyboard.press("Enter");
    await expect(page.getByRole("alert")).toBeVisible();
    await expect(nameField(page)).toHaveValue("Tide chart");
    await page.unroute("**/name?*");
    await page.keyboard.press("Enter");
    await expect(barOf(page).getByRole("button", {name: "Tide chart"})).toBeFocused();
    await expect(page.getByRole("alert")).toHaveCount(0);
  });

  test("ADM-023-F: a narrow bar keeps the icon and each control in one row", async () => {
    const {page} = fixture;
    await createThreadOverApi(fixture, {
      artifactId: guide.artifact.id, body: "Add a map.", idempotencyKey: "a-comment-for-the-bar", versionId: guide.version.id,
    });
    await page.reload();
    for (const width of [240, 320, 390]) {
      // eslint-disable-next-line no-await-in-loop
      await page.setViewportSize({height: 700, width});
      const controls = barOf(page).getByRole("button");
      // eslint-disable-next-line no-await-in-loop
      await expect(controls).toHaveCount(5);
      // eslint-disable-next-line no-await-in-loop
      for (const control of await controls.all()) {
        // eslint-disable-next-line no-await-in-loop
        await expect(control).toBeInViewport({ratio: 1});
      }
      // eslint-disable-next-line no-await-in-loop
      await expect(barOf(page)).toHaveCSS("height", "52px");
    }
    await accessOf(page, "Project").click();
    await expect(shareOf(page).getByRole("combobox", {name: "Who can open it"})).toBeFocused();
  });

  test("ADM-023-F: another member changes the name of a project artifact and sees who can open it", async () => {
    const {page} = fixture;
    await signInMember(fixture, await admitMember(fixture, "Ben", "member"));
    await page.reload();
    await barOf(page).getByRole("button", {name: "Harbor guide"}).click();
    await nameField(page).fill("Ben’s guide");
    await page.keyboard.press("Enter");
    await expect(barOf(page).getByRole("button", {name: "Ben’s guide"})).toBeFocused();
    await accessOf(page, "Project").click();
    await expect(shareOf(page)).toBeVisible();
  });
});
