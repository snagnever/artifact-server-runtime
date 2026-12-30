import {expect, type Page, test} from "@playwright/test";
import {z} from "zod";

import {currentReviewLink, publishNew} from "../support/publishing.js";
import {type BrowserFixture, libraryOf, localLogin, startBrowserFixture, stopBrowserFixture} from "./browser-fixture.js";

const content = `<!doctype html><html lang="en"><title>Tide</title><h1>Estuary</h1></html>`;

const motionSchema = z.array(z.object({end: z.number(), name: z.string()}));

const barOf = (page: Page) => page.getByRole("toolbar", {name: "Artifact viewer controls"});
const markOf = (page: Page) => page.getByRole("link", {name: "All artifacts"});

/** Keep the name and the end time of each animation of the bar and the mark. */
async function recordMotion(page: Page): Promise<void> {
  await page.addInitScript(`
    window.motionOfMark = [];
    document.addEventListener("animationstart", (event) => {
      if (!/^as-(mark|bar)-/u.test(event.animationName)) return;
      for (const animation of event.target.getAnimations()) {
        if (animation.animationName !== event.animationName) continue;
        window.motionOfMark.push({end: animation.effect.getComputedTiming().endTime, name: event.animationName});
      }
    }, true);
  `);
}

/** Return the recorded motion and start a new record. */
async function takeMotion(page: Page): Promise<z.infer<typeof motionSchema>> {
  return motionSchema.parse(await page.evaluate("window.motionOfMark.splice(0)"));
}

/** Wait for a number of motions, then return their names and start a new record. */
async function takeNames(page: Page, count: number): Promise<string[]> {
  await expect.poll(() => page.evaluate("window.motionOfMark.length")).toBeGreaterThanOrEqual(count);
  return (await takeMotion(page)).map(({name}) => name);
}

const boxOf = async (page: Page, selector: string) => {
  const box = await page.locator(selector).boundingBox();
  if (box === null) throw new Error(`${selector} has no box.`);
  return box;
};

test.describe("The mark on the bar", () => {
  let fixture: BrowserFixture;

  test.beforeEach(async ({browser}) => {
    fixture = await startBrowserFixture(browser);
    await localLogin(fixture);
  });

  test.afterEach(async () => stopBrowserFixture(fixture));

  const open = async (key: string): Promise<string> => {
    const {body} = await publishNew(fixture.server, fixture.installation, {
      accessSetting: "account_required", content, idempotencyKey: key,
    });
    await fixture.page.goto(currentReviewLink(body));
    await expect(fixture.page.locator(".as-artifact-frame")).toHaveAttribute("data-opened", "true");
    return body.artifact.id;
  };

  test("ADM-016-B: the mark opens like a book one time, goes to the edge of the menu, and leads to all artifacts", async () => {
    const {page} = fixture;
    await page.setViewportSize({height: 800, width: 1280});
    await recordMotion(page);
    await open("mark-on-bar-entry");
    await expect(page.locator(".as-focus-controls-dock")).toHaveAttribute("data-entrance", "rest");
    const entry = await takeMotion(page);
    expect(entry.map(({name}) => name).toSorted()).toEqual(["as-bar-open", "as-mark-fall", "as-mark-open"]);
    for (const {end} of entry) expect(end).toBeLessThan(1_000);

    // The mark is in the row of the bar and covers no button.
    const bar = await boxOf(page, ".as-focus-controls");
    const mark = await boxOf(page, ".as-focus-controls__mark");
    expect(bar.height).toBeLessThanOrEqual(46);
    expect(mark.y).toBeGreaterThanOrEqual(bar.y);
    expect(mark.y + mark.height).toBeLessThanOrEqual(bar.y + bar.height);
    const drawing = await boxOf(page, ".as-focus-controls__mark .as-focus-mark");
    const comment = await barOf(page).getByRole("button").first().boundingBox();
    expect(comment?.x).toBeGreaterThan(mark.x + mark.width);

    await barOf(page).getByRole("button", {name: "More"}).click();
    const menu = page.getByRole("dialog", {name: "Viewer options"});
    await expect(menu).toBeVisible();
    expect(await takeNames(page, 1)).toEqual(["as-mark-move"]);
    await expect.poll(async () => {
      const [edge, onMenu] = [await menu.boundingBox(), await boxOf(page, ".as-focus-mark--menu")];
      return Math.round((edge?.y ?? 0) - onMenu.y);
    }).toBe(22);
    await page.keyboard.press("Escape");
    await expect(menu).toHaveCount(0);
    expect(await takeNames(page, 1)).toEqual(["as-mark-move"]);
    await expect.poll(() => boxOf(page, ".as-focus-controls__mark .as-focus-mark")).toEqual(drawing);

    // The bar that returns does not repeat the long entry.
    await barOf(page).getByRole("button", {name: "More"}).click();
    await menu.getByRole("button", {name: "Hide this bar"}).click();
    await expect(markOf(page)).toBeHidden();
    // The mark goes to the menu, and the mark of the corner button opens.
    expect(await takeNames(page, 2)).toEqual(["as-mark-move", "as-mark-open"]);
    await page.getByRole("button", {name: "Show viewer controls"}).click();
    await expect(markOf(page)).toBeVisible();
    expect(await takeNames(page, 1)).toEqual(["as-mark-open"]);

    await markOf(page).click();
    await expect(libraryOf(page)).toBeVisible();
    expect(new URL(page.url()).searchParams.has("view")).toBe(false);
  });

  test("ADM-016-F: with less motion nothing moves, and the mark covers no comment and is no link in an installed window", async () => {
    const {page} = fixture;
    await page.emulateMedia({reducedMotion: "reduce"});
    await page.setViewportSize({height: 740, width: 390});
    await recordMotion(page);
    const artifactId = await open("mark-on-bar-less-motion");
    await expect(markOf(page)).toBeInViewport({ratio: 1});
    const more = barOf(page).getByRole("button", {name: "More"});
    await expect(more).toBeInViewport({ratio: 1});
    await more.click();
    await expect(page.locator(".as-focus-mark--menu")).toBeInViewport({ratio: 1});
    await page.keyboard.press("Escape");
    // A key goes to the menu until it closes and the focus returns to the button.
    await expect(page.getByRole("dialog", {name: "Viewer options"})).toBeHidden();
    await expect(more).toBeFocused();
    await page.keyboard.press("]");
    await expect(page.getByRole("complementary", {name: "Comments"})).toBeVisible();
    await expect(markOf(page)).toBeHidden();
    await expect(more).toBeInViewport({ratio: 1});

    await page.goto(`${fixture.server.baseUrl}/app/${artifactId}`);
    await expect(barOf(page)).toBeVisible();
    await expect(page.locator(".as-focus-controls__mark")).toBeVisible();
    await expect(markOf(page)).toHaveCount(0);
    expect(await takeMotion(page)).toEqual([]);
  });
});
