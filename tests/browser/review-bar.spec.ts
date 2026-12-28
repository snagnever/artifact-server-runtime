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

  test("CMT-015-B: the bar changes the theme with one click, and the menu has the same choice", async () => {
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

test.describe("The bar on a narrow screen", () => {
  const rows = Array.from({length: 60}, (_, index) => `<p>Reading ${index}</p>`).join("");
  const longPage = `<!doctype html><html lang="en"><title>Tide</title><h1 id="heading">Estuary</h1>
    <div id="list" style="height:120px;overflow:auto">${rows}</div>${rows}</html>`;
  const longMarkdown = Array.from({length: 60}, (_, index) => `Reading ${index}`).join("\n\n");
  let fixture: BrowserFixture;

  const open = async (options: {content: string; key: string; mediaType?: string; path?: string}): Promise<void> => {
    const {content: text, key, ...file} = options;
    const {body} = await publishNew(fixture.server, fixture.installation, {
      accessSetting: "account_required", content: text, idempotencyKey: key, ...file,
    });
    await fixture.page.goto(currentReviewLink(body));
  };
  /** Turn the wheel in small steps, as a person moves a page. */
  const scroll = async (distance: number): Promise<void> => {
    const {page} = fixture;
    await page.mouse.move(180, 400);
    for (let step = 0; step < 6; step += 1) {
      // eslint-disable-next-line no-await-in-loop
      await page.mouse.wheel(0, distance / 6);
      // eslint-disable-next-line no-await-in-loop
      await page.waitForTimeout(40);
    }
  };

  test.beforeEach(async ({browser}) => {
    fixture = await startBrowserFixture(browser, {colorScheme: "light", hasTouch: true});
    await localLogin(fixture);
    await fixture.page.setViewportSize({height: 640, width: 360});
  });

  test.afterEach(async () => stopBrowserFixture(fixture));

  test("CMT-015-B CMT-015-F: the bar leaves while the person reads forward, and one button always shows it", async () => {
    const {page} = fixture;
    await open({content: longPage, key: "review-bar-narrow-scroll"});
    const bar = barOf(page);
    const show = page.getByRole("button", {name: "Show viewer controls"});
    await expect(documentOf(page).locator("#heading")).toBeVisible();
    const frame = await page.locator(".as-artifact-frame").boundingBox();
    expect(frame?.height).toBe(640);
    await scroll(600);
    await expect(bar).toBeHidden();
    await expect(show).toBeInViewport({ratio: 1});
    await scroll(-200);
    await expect(bar).toBeVisible();
    // The button shows the bar, and the page that still moves does not hide it.
    await scroll(400);
    await expect(bar).toBeHidden();
    await show.tap();
    await scroll(200);
    await expect(bar).toBeVisible();
    // Comments keep the bar, and the page keeps its size and its position.
    await bar.getByRole("button", {name: "Comments 0 open"}).tap();
    await expect(page.getByRole("complementary", {name: "Comments"})).toBeVisible();
    expect(await page.locator(".as-artifact-frame").boundingBox()).toMatchObject({height: 640, width: 360, x: 0});
    expect(await page.locator(".as-focus-controls-dock").boundingBox()).toMatchObject({width: 360, x: 0});
    await page.getByRole("button", {name: "Close comments"}).tap();
    await expect(bar.getByRole("button", {name: "Comments 0 open"})).toBeFocused();
  });

  test("CMT-015-F: the bar stays during a comment, after a manual choice, and for a small list", async () => {
    const {page} = fixture;
    await open({content: longPage, key: "review-bar-narrow-stays"});
    const bar = barOf(page);
    const show = page.getByRole("button", {name: "Show viewer controls"});
    await expect(documentOf(page).locator("#heading")).toBeVisible();
    await documentOf(page).locator("#list").evaluate(async (list) => {
      for (const top of [40, 200, 400, 600]) {
        list.scrollTop = top;
        // eslint-disable-next-line no-await-in-loop
        await new Promise((resolve) => { requestAnimationFrame(resolve); });
      }
    });
    await expect(bar).toBeVisible();
    await bar.getByRole("button", {name: "Add comment"}).tap();
    await scroll(600);
    await expect(bar).toBeVisible();
    await bar.getByRole("button", {name: "Add comment"}).tap();
    await bar.getByRole("button", {name: "More"}).tap();
    await page.getByRole("button", {name: "Hide this bar"}).tap();
    await scroll(-900);
    await expect(show).toBeVisible();
    await expect(bar).toBeHidden();
    await show.tap();
    await expect(bar).toBeVisible();
    // A wide screen has space for the bar.
    await page.setViewportSize({height: 640, width: 1280});
    await page.waitForTimeout(2_100);
    await scroll(600);
    await expect(bar).toBeVisible();
  });

  test("CMT-015-B: the bar also leaves in a Markdown page and in its source", async () => {
    const {page} = fixture;
    await open({content: longMarkdown, key: "review-bar-narrow-markdown", mediaType: "text/markdown", path: "index.md"});
    const bar = barOf(page);
    await expect(documentOf(page).getByText("Reading 0", {exact: true})).toBeVisible();
    await scroll(600);
    await expect(bar).toBeHidden();
    await scroll(-900);
    await expect(bar).toBeVisible();
    await page.getByRole("tab", {exact: true, name: "Source"}).click();
    await scroll(600);
    await expect(bar).toBeHidden();
  });
});
