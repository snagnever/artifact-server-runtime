import {expect, type Page, test} from "@playwright/test";

import {publishNew} from "../support/publishing.js";
import {type BrowserFixture, openInFrame, startBrowserFixture, stopBrowserFixture} from "./browser-fixture.js";

const day = 86_400_000;
const catalogOf = (page: Page) => page.getByRole("complementary", {name: "Artifact catalog"});
const rowOf = (page: Page, name: string) => catalogOf(page).getByRole("button", {name: new RegExp(`^${name} ·`, "u")});
const headerOf = (page: Page) => page.locator(".as-preview-header");

/** The number of animations that run in one element. A change of color is a transition, not motion. */
const motionIn = (page: Page, selector: string): Promise<number> =>
  page.locator(selector).first().evaluate((element) =>
    element.getAnimations({subtree: true}).filter((animation) => animation instanceof CSSAnimation).length);

test.describe("The look of Review", () => {
  let fixture: BrowserFixture;
  let ago = 0;

  test.beforeEach(async ({browser}) => {
    // Noon keeps each date on the same calendar day in each time zone of the test computer.
    const noon = new Date().setHours(12, 0, 0, 0);
    fixture = await startBrowserFixture(browser, {clock: {now: () => new Date(noon - ago * day)}});
    const publish = async (name: string, days: number, accessSetting: "account_required" | "public_link") => {
      ago = days;
      await publishNew(fixture.server, fixture.installation, {
        accessSetting,
        content: `<!doctype html><title>${name}</title><h1>${name}</h1>`,
        idempotencyKey: `look-of-review-${days}`,
        name,
      });
    };
    await publish("Old map", 400, "account_required");
    await publish("Harbor plan", 3, "account_required");
    await publish("Tide table", 1, "public_link");
    await publish("Crew list", 0, "account_required");
    ago = 0;
    await fixture.page.goto(`${fixture.server.baseUrl}/review?project=prj_default`);
    await openInFrame(fixture.page, /^Harbor plan/u);
    await expect(headerOf(fixture.page).getByRole("heading", {name: "Harbor plan"})).toBeVisible();
  });

  test.afterEach(async () => {
    await stopBrowserFixture(fixture);
  });

  test("ADM-018-B: the catalog has periods, and each level of access has its icon and its name", async () => {
    const {page} = fixture;
    const oldYear = new Date(Date.now() - 400 * day).getFullYear();
    await expect(catalogOf(page).getByRole("heading", {level: 2})).toHaveText([
      "Today", "Yesterday", "Last 7 days", new RegExp(`^[A-Z][a-z]+ ${oldYear}$`, "u"),
    ]);
    await expect(catalogOf(page).getByRole("region", {name: "Yesterday"}).getByRole("button"))
      .toHaveAccessibleName(/^Tide table · Public ·/u);

    await expect(rowOf(page, "Tide table").locator("[data-access=public_link]")).toBeVisible();
    await expect(rowOf(page, "Harbor plan")).toHaveAccessibleName(/^Harbor plan · Project ·/u);
    await expect(rowOf(page, "Harbor plan").locator("[data-access]")).toHaveCount(0);
    await expect(headerOf(page).locator("[data-access=account_required]")).toBeVisible();
    await expect(headerOf(page).getByRole("button", {name: "Who can open it: Project"})).toBeVisible();
    await expect(headerOf(page)).not.toContainText("Version");

    await catalogOf(page).getByRole("button", {name: /^Filter artifacts/u}).click();
    await page.getByRole("combobox", {name: "Sort artifacts"}).selectOption("comments");
    await page.keyboard.press("Escape");
    await expect(catalogOf(page).getByRole("heading", {level: 2})).toHaveCount(0);
    await expect(catalogOf(page).locator("[data-result] time")).toHaveCount(4);
  });

  test("ADM-018-F: a new level appears at once, and only the icon of a control moves", async () => {
    const {page} = fixture;
    await headerOf(page).getByRole("button", {name: "Share"}).click();
    const share = page.getByRole("dialog", {name: "Share artifact"});
    await share.getByRole("combobox", {name: "Who can open it"}).selectOption("Only the owner");
    await share.getByRole("button", {name: "Save", exact: true}).click();
    await expect(headerOf(page).locator("[data-access=restricted]")).toBeVisible();
    await expect(headerOf(page).getByLabel("Only the owner")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(rowOf(page, "Harbor plan")).toHaveAccessibleName(/^Harbor plan · Only the owner ·/u);
    await expect(rowOf(page, "Harbor plan").locator("[data-access=restricted]")).toBeVisible();

    const more = headerOf(page).getByRole("button", {name: "More"});
    await more.hover();
    expect(await motionIn(page, ".as-preview-header .lucide-ellipsis")).toBeGreaterThan(0);
    await rowOf(page, "Tide table").hover();
    expect(await motionIn(page, ".as-artifact-card [data-access=public_link]")).toBe(0);

    await page.emulateMedia({reducedMotion: "reduce"});
    await more.hover();
    expect(await motionIn(page, ".as-preview-header .lucide-ellipsis")).toBe(0);
  });
});
