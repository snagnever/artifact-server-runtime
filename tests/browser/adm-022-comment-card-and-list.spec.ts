import {AxeBuilder} from "@axe-core/playwright";
import {expect, test, type Locator, type Page} from "@playwright/test";

import {currentReviewLink, publishNew} from "../support/publishing.js";
import {type BrowserFixture, startBrowserFixture, stopBrowserFixture} from "./browser-fixture.js";
import {createReplyOverApi, createThreadOverApi, listThreadsOverApi} from "./comment-api.js";

const guide = `<!doctype html><html lang="en"><title>Tide</title>
  <style>body { margin: 48px; } h1, h2, p { width: 300px; }</style>
  <h1 id="heading">Estuary</h1>
  <p id="paragraph">A second item</p>
  <div style="height: 1400px"></div>
  <h2 id="outlet">South outlet</h2>
  <div style="height: 900px"></div>
  <script>
    addEventListener("click", (event) => {
      if (event.target.id !== "paragraph") return;
      const false_ = {height: 1e9, left: -1e9, top: 1e9, width: 1e9};
      addEventListener("message", ({data}) => {
        const id = String(data).split("as-page-follow-mark:")[1];
        if (id) setInterval(() => parent.postMessage({id, rect: false_, type: "as-page-mark-place"}, "*"), 20);
      });
    });
  </script>
</html>`;

const barOf = (page: Page) => page.getByRole("toolbar", {name: "Artifact viewer controls"});
const countOf = (page: Page, count: number) => barOf(page).getByRole("button", {name: `Comments ${count} open`});
const listOf = (page: Page) => page.getByRole("region", {name: "Comments", exact: true});
const cardOf = (page: Page) => page.getByRole("region", {name: /^Comment by /u});
const panelOf = (page: Page) => page.getByRole("complementary", {name: "Artifact inspector"});
const pageOf = (page: Page) => page.frameLocator(".as-artifact-frame").frameLocator("iframe");
const markOf = (page: Page, number: number) => pageOf(page).getByRole("button", {exact: true, name: `Comment ${number}`});

async function boxOf(target: Locator): Promise<{height: number; width: number; x: number; y: number}> {
  const box = await target.boundingBox();
  if (box === null) throw new Error("The element is not visible.");
  return box;
}

/** The card touches the mark with less than 20 pixels between them, and does not cover it. */
async function expectBeside(card: Locator, mark: Locator): Promise<void> {
  await expect(async () => {
    const [place, target] = [await boxOf(card), await boxOf(mark)];
    const across = Math.max(target.x - place.x - place.width, place.x - target.x - target.width);
    const along = Math.max(target.y - place.y - place.height, place.y - target.y - target.height);
    const distance = Math.max(across, along);
    expect(distance).toBeGreaterThanOrEqual(0);
    expect(distance).toBeLessThan(20);
  }).toPass();
}

test.describe("Existing comments in full screen", () => {
  let fixture: BrowserFixture;
  let artifactId: string;

  test.beforeEach(async ({browser}) => {
    fixture = await startBrowserFixture(browser);
    const {body} = await publishNew(fixture.server, fixture.installation, {
      accessSetting: "account_required", content: guide, idempotencyKey: crypto.randomUUID(),
    });
    artifactId = body.artifact.id;
    const version = {artifactId, versionId: body.version.id};
    const first = await createThreadOverApi(fixture, {
      ...version, body: "Use the name of the harbor.", idempotencyKey: crypto.randomUUID(), path: "index.html",
      anchor: {htmlAnchor: {selector: "#heading", tagName: "H1"}, originalText: "Estuary"},
    });
    await createThreadOverApi(fixture, {
      ...version, body: "Say when the outlet opens.", idempotencyKey: crypto.randomUUID(), path: "index.html",
      anchor: {htmlAnchor: {selector: "#outlet", tagName: "H2"}, originalText: "South outlet"},
    });
    await createThreadOverApi(fixture, {...version, body: "Add a map.", idempotencyKey: crypto.randomUUID()});
    await createReplyOverApi(fixture, {
      artifactId, body: "It is Santos.", idempotencyKey: crypto.randomUUID(), threadId: first.id,
    });
    await fixture.page.goto(currentReviewLink(body));
    await expect(countOf(fixture.page, 3)).toBeVisible();
  });

  test.afterEach(() => stopBrowserFixture(fixture));

  test("ADM-022-B: a mark opens a small card with the comment, where a person answers and resolves it", async () => {
    const {page} = fixture;
    const mark = pageOf(page).locator("button[data-plannotator-marker]").first();
    await mark.click();
    await expect(cardOf(page)).toContainText("Use the name of the harbor.");
    await expect(cardOf(page)).toContainText("It is Santos.");
    await expect(cardOf(page).getByRole("article")).toBeFocused();
    await expect(panelOf(page)).toHaveCount(0);
    await expect(barOf(page)).toBeVisible();
    await expect(page.locator(".as-preview-panel__body")).toHaveCSS("width", "1280px");
    await expect(cardOf(page)).toHaveCSS("transform", "none");
    await expectBeside(cardOf(page), mark);
    const card = await boxOf(cardOf(page));
    expect(card.width * card.height).toBeLessThan(1280 * 720 * 0.1);
    const accessibility = await new AxeBuilder({page}).include(".as-page-comment")
      .withTags(["wcag2a", "wcag2aa", "wcag22aa"]).analyze();
    expect(accessibility.violations).toEqual([]);

    // The card goes with the mark, also after a change of the window size.
    await page.mouse.move(900, 300);
    await page.mouse.wheel(0, 40);
    await expect.poll(async () => (await boxOf(cardOf(page))).y).toBeLessThan(card.y - 20);
    await expectBeside(cardOf(page), mark);
    await page.setViewportSize({height: 700, width: 1200});
    await expectBeside(cardOf(page), mark);

    await cardOf(page).getByRole("button", {exact: true, name: "Reply"}).click();
    const field = cardOf(page).getByRole("textbox", {name: "Reply"});
    await field.fill("Then use Santos.");
    await cardOf(page).getByRole("button", {name: "Post reply"}).click();
    await expect(cardOf(page).getByText("Then use Santos.", {exact: true})).toBeVisible();
    await expect(field).toHaveCount(0);

    const place = await boxOf(cardOf(page));
    await cardOf(page).getByRole("button", {name: "Resolve"}).click();
    await expect(countOf(page, 2)).toBeVisible();
    await expect(cardOf(page).getByRole("button", {name: "Reopen"})).toBeVisible();
    expect((await boxOf(cardOf(page))).x).toBeCloseTo(place.x, 0);
    await cardOf(page).getByRole("button", {name: "Reopen"}).click();
    await expect(countOf(page, 3)).toBeVisible();
    await cardOf(page).getByRole("button", {name: "Resolve"}).click();
    await expect(countOf(page, 2)).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(cardOf(page)).toHaveCount(0);
    await expect(page.locator(".as-preview-panel")).toBeFocused();
    await expect(barOf(page)).toBeVisible();
    expect((await listThreadsOverApi(fixture, artifactId)).filter(({state}) => state === "resolved")).toHaveLength(1);
  });

  test("ADM-022-B: the number in the bar opens a small list, and a row goes to its comment", async () => {
    const {page} = fixture;
    await countOf(page, 3).click();
    await expect(listOf(page).getByRole("listitem")).toHaveText([
      /^1Use the name of the harbor\..*1 reply$/u, /^2Say when the outlet opens\./u, /^Add a map\./u,
    ]);
    await expect(countOf(page, 3)).toHaveAttribute("aria-expanded", "true");
    await expect(panelOf(page)).toHaveCount(0);
    await expect(page.locator(".as-preview-panel__body")).toHaveCSS("width", "1280px");
    await expect(listOf(page)).toHaveCSS("transform", "none");
    const list = await boxOf(listOf(page));
    expect(list.y + list.height).toBeLessThan((await boxOf(barOf(page))).y);
    const accessibility = await new AxeBuilder({page}).include(".as-page-comment")
      .withTags(["wcag2a", "wcag2aa", "wcag22aa"]).analyze();
    expect(accessibility.violations).toEqual([]);

    // The keyboard goes to the second row, and the page scrolls to its mark.
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("Enter");
    await expect(cardOf(page)).toContainText("Say when the outlet opens.");
    await expect(pageOf(page).locator("#outlet")).toBeInViewport({ratio: 1});
    await expectBeside(cardOf(page), markOf(page, 2));

    // A comment on the complete version has no mark, so its card is above the bar.
    await cardOf(page).getByRole("button", {name: "Show comments"}).click();
    await listOf(page).getByRole("button", {name: /Add a map/u}).click();
    await expect(cardOf(page)).toContainText("Whole version");
    await expect(cardOf(page)).toHaveAttribute("data-side", "bar");
    await cardOf(page).getByRole("button", {name: "Close comment"}).click();
    await expect(cardOf(page)).toHaveCount(0);

    // The key opens and closes the same list, and the list leads to the panel.
    await page.keyboard.press("]");
    await expect(listOf(page)).toBeVisible();
    await page.keyboard.press("]");
    await expect(listOf(page)).toHaveCount(0);
    await expect(countOf(page, 3)).toBeFocused();
    await page.keyboard.press("]");
    await listOf(page).getByRole("button", {name: "Add a comment"}).click();
    await expect(page.getByRole("textbox", {name: "Add a comment"})).toBeFocused();
    await page.keyboard.press("Escape");
    await countOf(page, 3).click();
    await listOf(page).getByRole("button", {name: "Open the comments panel"}).click();
    await expect(panelOf(page).getByRole("article")).toHaveCount(3);
    await expect(listOf(page)).toHaveCount(0);
  });

  test("ADM-022-F: a refused change keeps the card, and a page that reports a false place cannot move it out of the window", async () => {
    const {page} = fixture;
    await pageOf(page).locator("#paragraph").click();
    await pageOf(page).locator("button[data-plannotator-marker]").first().click();
    await expect(cardOf(page)).toHaveAttribute("data-side", "bar");
    await expect(cardOf(page)).toBeInViewport({ratio: 1});
    const endpoint = "**/api/v1/artifacts/*/comments/*?*";
    await page.route(endpoint, (route) => route.request().method() === "PATCH"
      ? route.fulfill({json: {error: {code: "TEMPORARILY_UNAVAILABLE", message: "Could not resolve."}}, status: 503})
      : route.continue());
    await cardOf(page).getByRole("button", {name: "Resolve"}).click();
    await expect(cardOf(page).getByRole("alert")).toContainText("Could not resolve.");
    await page.unroute(endpoint);
    await cardOf(page).getByRole("button", {name: "Resolve"}).click();
    await expect(cardOf(page).getByRole("button", {name: "Reopen"})).toBeVisible();
    await expect(cardOf(page).getByRole("alert")).toHaveCount(0);
  });

  test("ADM-022-F: a narrow window and the end of full screen continue with the same comment and the same answer", async () => {
    const {page} = fixture;
    const reply = page.getByRole("textbox", {name: "Reply"});
    await pageOf(page).locator("button[data-plannotator-marker]").first().click();
    await cardOf(page).getByRole("button", {exact: true, name: "Reply"}).click();
    await reply.fill("Then use Santos.");
    // A tablet in portrait has the sheet with the discussion.
    await page.setViewportSize({height: 1100, width: 834});
    await expect(cardOf(page)).toHaveCount(0);
    const sheet = page.getByRole("complementary", {name: "Comments"});
    await expect(sheet.locator('[aria-current="true"]')).toContainText("Use the name of the harbor.");
    await expect(reply).toHaveValue("Then use Santos.");
    await sheet.getByRole("button", {name: "Close comments"}).click();

    await page.setViewportSize({height: 720, width: 1280});
    await pageOf(page).locator("button[data-plannotator-marker]").first().click();
    await expect(cardOf(page).getByRole("textbox", {name: "Reply"})).toHaveValue("Then use Santos.");
    await page.locator(".as-preview-panel").focus();
    await page.keyboard.press("f");
    await expect(panelOf(page).locator('[aria-current="true"]')).toContainText("Use the name of the harbor.");
    await expect(reply).toHaveValue("Then use Santos.");
    await expect(reply).toHaveCount(1);
  });
});
