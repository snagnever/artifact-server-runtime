import {expect, type Page, test} from "@playwright/test";

import {currentReviewLink, publishNew} from "../support/publishing.js";
import {type BrowserFixture, localLogin, startBrowserFixture, stopBrowserFixture} from "./browser-fixture.js";

const content = `<!doctype html><html lang="en"><title>Tide</title>
  <h1 id="heading">Estuary</h1><p id="paragraph">A second item</p></html>`;

const barOf = (page: Page) => page.getByRole("toolbar", {name: "Artifact viewer controls"});

const documentOf = (page: Page) => page.frameLocator(".as-artifact-frame").frameLocator("iframe");

/** The contrast of the text of an element with its own background, as WCAG defines it. */
const contrastOf = (page: Page, name: string) =>
  barOf(page).getByRole("button", {exact: true, name}).evaluate((button) => {
    const canvas = document.createElement("canvas").getContext("2d", {willReadFrequently: true});
    if (canvas === null) throw new Error("No canvas.");
    const luminance = (color: string): number => {
      canvas.clearRect(0, 0, 1, 1);
      canvas.fillStyle = color;
      canvas.fillRect(0, 0, 1, 1);
      const [red = 0, green = 0, blue = 0] = Array.from(canvas.getImageData(0, 0, 1, 1).data, (value) => {
        const part = value / 255;
        return part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
    };
    const {backgroundColor, color} = getComputedStyle(button);
    const [low = 0, high = 0] = [luminance(backgroundColor), luminance(color)].toSorted((a, b) => a - b);
    return (high + 0.05) / (low + 0.05);
  });

test.describe("The bar of the full-screen view", () => {
  let fixture: BrowserFixture;
  let link: string;

  test.beforeEach(async ({browser}) => {
    fixture = await startBrowserFixture(browser, {colorScheme: "light"});
    const {body} = await publishNew(fixture.server, fixture.installation, {
      accessSetting: "account_required", content, idempotencyKey: "review-bar-controls",
    });
    link = currentReviewLink(body);
    await localLogin(fixture);
    await fixture.page.goto(link);
  });

  test.afterEach(async () => stopBrowserFixture(fixture));

  test("CMT-015-B: Share stays readable under the pointer, and a hint opens only after the pointer rests", async () => {
    const {page} = fixture;
    const share = barOf(page).getByRole("button", {exact: true, name: "Share"});
    const hint = page.getByRole("tooltip");
    await share.hover();
    await expect(share).toHaveCSS("cursor", "pointer");
    await expect(hint).toHaveCount(0);
    expect(await contrastOf(page, "Share")).toBeGreaterThan(4.5);
    await expect(hint).toHaveText("Copy the link, or change who can open it");
    await page.emulateMedia({colorScheme: "dark"});
    await expect.poll(async () => contrastOf(page, "Share")).toBeGreaterThan(4.5);
    // The hint does not wait for the pointer, because the page takes its events.
    await barOf(page).hover({position: {x: 2, y: 20}});
    await expect(hint).toHaveCount(0);
    await share.click();
    await expect(page.getByRole("dialog", {name: "Share artifact"})).toBeVisible();
    await expect(hint).toHaveCount(0);
    // The closed dialog gives the focus back without a hint, so Escape stays free.
    await page.mouse.move(5, 5);
    await page.keyboard.press("Escape");
    await expect(share).toBeFocused();
    await expect(hint).toHaveCount(0);
    await page.keyboard.press("Tab");
    await expect(hint).toHaveText("Theme: Auto (same as this device)");
  });

  test("CMT-015-B: the bar changes the theme and hides itself with one click each", async () => {
    const {page} = fixture;
    const scheme = () => page.locator("html").evaluate((root) => getComputedStyle(root).colorScheme);
    for (const [now, after, colors] of [
      ["Auto", "Light", "light"], ["Light", "Dark", "dark"], ["Dark", "Auto", "light"],
    ] as const) {
      // eslint-disable-next-line no-await-in-loop
      await barOf(page).getByRole("button", {name: `Theme: ${now}`}).click();
      // eslint-disable-next-line no-await-in-loop
      await expect(barOf(page).getByRole("button", {name: `Theme: ${after}`})).toBeVisible();
      // eslint-disable-next-line no-await-in-loop
      await expect.poll(scheme).toBe(colors);
    }
    // The menu has the same choice.
    await barOf(page).getByRole("button", {name: "Theme: Auto"}).click();
    await barOf(page).getByRole("button", {name: "More"}).click();
    const menu = page.getByRole("dialog", {name: "Viewer options"});
    await expect(menu.getByRole("radio", {name: "Light"})).toBeChecked();
    await menu.getByRole("radio", {name: "Dark"}).check();
    await page.keyboard.press("Escape");
    await expect(barOf(page).getByRole("button", {name: "Theme: Dark"})).toBeVisible();

    await barOf(page).getByRole("button", {name: "Hide this bar"}).click();
    await expect(barOf(page)).toBeHidden();
    await page.getByRole("button", {name: "Show viewer controls"}).click();
    await expect(barOf(page)).toBeVisible();
  });

  test("CMT-015-B: the close icon of Review and the button on the page both go back to full screen", async () => {
    const {page} = fixture;
    const back = page.getByRole("button", {name: "Back to full screen"});
    const corner = page.locator(".as-preview-panel__body").getByRole("button", {exact: true, name: "Full screen"});
    for (const button of [back, corner]) {
      // eslint-disable-next-line no-await-in-loop
      await expect(barOf(page)).toBeVisible();
      // eslint-disable-next-line no-await-in-loop
      await expect(corner).toHaveCount(0);
      // eslint-disable-next-line no-await-in-loop
      await page.locator(".as-preview-panel").focus();
      // eslint-disable-next-line no-await-in-loop
      await page.keyboard.press("f");
      // eslint-disable-next-line no-await-in-loop
      await button.click();
    }
    await expect(barOf(page)).toBeVisible();
    await expect(page).toHaveURL(/view=focus/u);
  });

  test("CMT-001-B DRF-001-B: the only target of a comment can be removed, and its text returns with the target", async () => {
    const {page} = fixture;
    await barOf(page).getByRole("button", {name: "Add comment"}).click();
    const heading = documentOf(page).locator("#heading");
    const field = page.getByRole("textbox", {name: "Comment on selection"});
    await heading.click();
    await field.fill("Shorter name");
    await page.getByRole("button", {name: "Remove target 1"}).click();
    await expect(field).toHaveCount(0);
    await expect(documentOf(page).locator("[data-plannotator-pinpoint-box][data-pinned]")).toHaveCount(0);
    // Annotate stays on, so the person can select another element at once.
    await expect(barOf(page).getByRole("button", {name: "Add comment"})).toHaveAttribute("aria-pressed", "true");
    await documentOf(page).locator("#paragraph").click();
    await expect(field).toHaveValue("");
    await page.getByRole("button", {name: "Remove target 1"}).click();
    await heading.click();
    await expect(field).toHaveValue("Shorter name");
  });
});
