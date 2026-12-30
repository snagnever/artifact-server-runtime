import {AxeBuilder} from "@axe-core/playwright";
import {expect, test, type Locator, type Page} from "@playwright/test";

import {currentReviewLink, publishNew} from "../support/publishing.js";
import {type BrowserFixture, startBrowserFixture, stopBrowserFixture} from "./browser-fixture.js";
import {listThreadsOverApi} from "./comment-api.js";

const guide = `<!doctype html><html lang="en"><title>Tide</title>
  <style>body { margin: 48px; } p { width: 300px; }</style>
  <h1 id="heading" style="width: 300px">Estuary</h1>
  <p id="paragraph">A second item</p>
  <div style="height: 1400px"></div>
  <p id="last">The last item</p>
  <script>
    addEventListener("click", (event) => {
      if (event.target.id !== "last") return;
      const rect = {height: 1e9, left: -1e9, top: 1e9, width: 1e9};
      setInterval(() => parent.postMessage({rect, type: "plannotator-bridge-selection-rect"}, "*"), 20);
    });
  </script>
</html>`;

const barOf = (page: Page) => page.getByRole("toolbar", {name: "Artifact viewer controls"});
const cardOf = (page: Page) => page.getByRole("region", {name: "New comment"});
const panelOf = (page: Page) => page.getByRole("complementary", {name: "Artifact inspector"});
const listOf = (page: Page) => page.getByRole("complementary", {name: "Artifact catalog"});
const pageOf = (page: Page) => page.frameLocator(".as-artifact-frame").frameLocator("iframe");

async function boxOf(target: Locator): Promise<{height: number; width: number; x: number; y: number}> {
  const box = await target.boundingBox();
  if (box === null) throw new Error("The element is not visible.");
  return box;
}

test.describe("A new comment in full screen", () => {
  let fixture: BrowserFixture;
  let artifactId: string;

  test.beforeEach(async ({browser}) => {
    fixture = await startBrowserFixture(browser);
    const {body} = await publishNew(fixture.server, fixture.installation, {
      accessSetting: "account_required", content: guide, idempotencyKey: crypto.randomUUID(),
    });
    artifactId = body.artifact.id;
    await fixture.page.goto(currentReviewLink(body));
    await expect(barOf(fixture.page)).toBeVisible();
  });

  test.afterEach(() => stopBrowserFixture(fixture));

  test("ADM-021-B: a comment on a part of the page has a small card beside it, and the page keeps the window", async () => {
    const {page} = fixture;
    const heading = pageOf(page).locator("#heading");
    const field = page.getByRole("textbox", {name: "Comment on selection"});
    await barOf(page).getByRole("button", {name: "Add comment"}).click();
    await heading.click();
    await expect(field).toBeFocused();
    await expect(panelOf(page)).toHaveCount(0);
    await expect(listOf(page)).toHaveCount(0);
    await expect(barOf(page)).toBeVisible();
    await expect(page.locator(".as-preview-panel__body")).toHaveCSS("width", "1280px");
    await expect(cardOf(page)).toHaveCSS("transform", "none");
    const target = await boxOf(heading);
    const card = await boxOf(cardOf(page));
    expect(card.y).toBeGreaterThanOrEqual(target.y + target.height);
    expect(card.y - target.y - target.height).toBeLessThan(20);
    expect(Math.abs(card.x - target.x)).toBeLessThan(5);
    expect(card.width * card.height).toBeLessThan(1280 * 720 * 0.08);

    await field.fill("Use the name of the harbor.");
    // The button changes from pale to full color. The check reads the colors that stay.
    await expect(page.getByRole("button", {name: "Post comment"})).toHaveCSS("opacity", "1");
    const accessibility = await new AxeBuilder({page}).include(".as-page-comment")
      .withTags(["wcag2a", "wcag2aa", "wcag22aa"]).analyze();
    expect(accessibility.violations).toEqual([]);

    // The card goes with the target.
    await page.mouse.move(900, 300);
    await page.mouse.wheel(0, 40);
    await expect.poll(async () => (await boxOf(cardOf(page))).y).toBeCloseTo(card.y - 40, 0);

    await page.getByRole("button", {name: "Post comment"}).click();
    await expect(cardOf(page)).toHaveCount(0);
    await expect(barOf(page).getByRole("button", {name: "Comments 1 open"})).toBeVisible();
    await expect(panelOf(page)).toHaveCount(0);
    expect(await listThreadsOverApi(fixture, artifactId)).toMatchObject([
      {anchor: {originalText: "Estuary"}, body: "Use the name of the harbor.", path: "index.html"},
    ]);
  });

  test("ADM-021-B: C opens a card for the complete version above the bar, and the panel continues with its draft", async () => {
    const {page} = fixture;
    const note = page.getByRole("textbox", {name: "Add a comment"});
    await page.locator(".as-preview-panel").focus();
    await page.keyboard.press("c");
    await expect(note).toBeFocused();
    await expect(panelOf(page)).toHaveCount(0);
    await expect(cardOf(page)).toHaveCSS("transform", "none");
    const card = await boxOf(cardOf(page));
    expect(card.y + card.height).toBeLessThan((await boxOf(barOf(page))).y);
    await note.fill("Add a map.");
    await note.press("Escape");
    await expect(cardOf(page)).toHaveCount(0);
    await expect(page.locator(".as-preview-panel")).toBeFocused();
    await page.keyboard.press("c");
    await expect(note).toHaveValue("Add a map.");
    await expect(note).toBeFocused();

    await page.locator(".as-preview-panel").focus();
    await page.keyboard.press("]");
    await expect(cardOf(page)).toHaveCount(0);
    await page.getByRole("button", {name: "Open the comments panel"}).click();
    await expect(panelOf(page)).toBeVisible();
    await expect(note).toHaveValue("Add a map.");
    await page.getByRole("button", {name: "Post comment"}).click();
    await expect(panelOf(page).getByRole("article")).toContainText("Add a map.");
    expect(await listThreadsOverApi(fixture, artifactId)).toMatchObject([{body: "Add a map.", path: null}]);
  });

  test("ADM-021-F: a refused comment keeps its text and its target in the card and shows the reason", async () => {
    const {page} = fixture;
    const field = page.getByRole("textbox", {name: "Comment on selection"});
    await barOf(page).getByRole("button", {name: "Add comment"}).click();
    await pageOf(page).locator("#heading").click();
    await field.fill("Shorter");
    const endpoint = "**/api/v1/artifacts/*/versions/*/comments?*";
    await page.route(endpoint, (route) => route.request().method() === "POST"
      ? route.fulfill({json: {error: {code: "TEMPORARILY_UNAVAILABLE", message: "Could not post."}}, status: 503})
      : route.continue());
    await page.getByRole("button", {name: "Post comment"}).click();
    await expect(cardOf(page).getByRole("alert")).toContainText("Could not post.");
    await expect(field).toHaveValue("Shorter");
    await expect(page.getByRole("list", {name: "Selected targets"})).toHaveText("Estuary");
    await page.unroute(endpoint);
    await page.getByRole("button", {name: "Retry post"}).click();
    await expect(cardOf(page)).toHaveCount(0);
    expect(await listThreadsOverApi(fixture, artifactId)).toHaveLength(1);
  });

  test("ADM-021-F: a page that reports a false place cannot move the card out of the window", async () => {
    const {page} = fixture;
    // The page starts its false reports, and then the person comments.
    await pageOf(page).locator("#last").click();
    await barOf(page).getByRole("button", {name: "Add comment"}).click();
    await pageOf(page).locator("#last").click();
    const field = page.getByRole("textbox", {name: "Comment on selection"});
    await expect(field).toBeFocused();
    await expect(cardOf(page)).toHaveAttribute("data-side", "bar");
    await expect(cardOf(page)).toBeInViewport({ratio: 1});
    await field.fill("Remove this item.");
    await page.getByRole("button", {name: "Post comment"}).click();
    await expect(cardOf(page)).toHaveCount(0);
    expect(await listThreadsOverApi(fixture, artifactId)).toHaveLength(1);
  });

  test("ADM-021-F: a change of the window or of the view keeps the comment that the person writes", async () => {
    const {page} = fixture;
    const field = page.getByRole("textbox", {name: "Comment on selection"});
    await barOf(page).getByRole("button", {name: "Add comment"}).click();
    await pageOf(page).locator("#heading").click();
    await field.fill("Shorter");
    // A tablet in portrait has the sheet under the page.
    await page.setViewportSize({height: 1100, width: 834});
    await expect(cardOf(page)).toHaveCount(0);
    await expect(page.getByRole("complementary", {name: "Comments"})).toBeVisible();
    await expect(field).toHaveValue("Shorter");
    await page.getByRole("button", {name: "Cancel"}).click();
    await expect(page.getByRole("complementary", {name: "Comments"})).toBeHidden();

    await page.setViewportSize({height: 720, width: 1280});
    await pageOf(page).locator("#heading").click();
    await expect(cardOf(page)).toBeVisible();
    await expect(field).toHaveValue("Shorter");
    await page.locator(".as-preview-panel").focus();
    await page.keyboard.press("f");
    await expect(panelOf(page)).toBeVisible();
    await expect(field).toHaveValue("Shorter");
    await expect(field).toHaveCount(1);
  });
});
