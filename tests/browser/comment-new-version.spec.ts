import {AxeBuilder} from "@axe-core/playwright";
import {type Browser, expect, type Page, test} from "@playwright/test";

import {currentReviewLink, exactReviewLink, type PublishResponse, publishVersion} from "../support/publishing.js";
import {
  type BrowserFixture,
  libraryOf,
  localLogin,
  showFrame,
  startBrowserFixture,
  stopBrowserFixture,
} from "./browser-fixture.js";
import {createReplyOverApi, createThreadOverApi, listThreadsOverApi} from "./comment-api.js";
import {htmlPage, previewOf} from "./page-data-fixture.js";
import {publishFiles} from "./review-files-fixture.js";

const agentName = "AI agent of this server";
const barOf = (page: Page) => page.getByRole("toolbar", {name: "Artifact viewer controls"});
const panelOf = (page: Page) => page.getByRole("complementary", {name: "Artifact inspector"});
const markerOf = (page: Page) => previewOf(page).locator("button[data-plannotator-marker]");
const unavailable = "Location unavailable in this version.";

/** A page that writes its list after a time, as a page does when its data comes. */
const laterPage = (milliseconds: number) => `<title>Shop</title>
  <style>main { margin: 40px auto; width: 640px; } button { float: right; }</style>
  <main><h1>Bike shop</h1><section><p>Tasks</p><ul id="tasks"></ul></section></main>
  <script>setTimeout(() => {
    document.getElementById("tasks").innerHTML = "<li>Order tires</li><li>Repair the lift</li>";
  }, ${milliseconds});</script>`;

/** The place of a comment, as the viewer stores it for a selected text or a clicked element. */
interface PassageAnchor {
  readonly htmlAnchor: {readonly selector: string; readonly tagName: string} | null;
  readonly originalText: string;
}
const textOf = (originalText: string): PassageAnchor => ({htmlAnchor: null, originalText});
const firstTask: PassageAnchor = {
  htmlAnchor: {selector: "#tasks > li:nth-child(1)", tagName: "LI"},
  originalText: "Order tires",
};

test.describe("Comments after a new version", () => {
  let fixture: BrowserFixture;

  const start = async (browser: Browser, html: string): Promise<PublishResponse> => {
    fixture = await startBrowserFixture(browser);
    await localLogin(fixture);
    return publishFiles(fixture, [htmlPage("index.html", html)], {mode: "interact", name: "Shop"});
  };
  const publishNext = async ({artifact, version}: PublishResponse, html: string) => (await publishVersion(
    fixture.server,
    fixture.installation,
    {
      artifactId: artifact.id,
      content: `<!doctype html><html lang="en">${html}</html>`,
      expectedCurrentVersionId: version.id,
      idempotencyKey: crypto.randomUUID(),
    },
  )).body;
  const comment = ({artifact, version}: PublishResponse, body: string, anchor?: PassageAnchor) =>
    createThreadOverApi(fixture, {
      anchor,
      artifactId: artifact.id,
      body,
      idempotencyKey: crypto.randomUUID(),
      path: "index.html",
      versionId: version.id,
    });
  const post = async (body: string) => {
    const {page} = fixture;
    await panelOf(page).getByRole("button", {name: "Add a comment"}).click();
    await page.getByRole("textbox", {name: "Add a comment"}).fill(body);
    await page.getByRole("button", {name: "Post comment"}).click();
    await expect(panelOf(page).getByRole("article").filter({hasText: body})).toBeVisible();
  };
  const noViolations = async (part: string) => {
    const {violations} = await new AxeBuilder({page: fixture.page}).include(part)
      .withTags(["wcag2a", "wcag2aa", "wcag22aa"]).analyze();
    expect(violations).toEqual([]);
  };

  test.afterEach(() => stopBrowserFixture(fixture));

  test("CMT-031-B: after an agent publishes a new version, that version shows the open comments of the last one with the answers", async ({browser}) => {
    const first = await start(browser, "<h1>Bike shop</h1>");
    const {page} = fixture;
    await page.goto(currentReviewLink(first));
    await showFrame(page);
    const panel = panelOf(page);
    await post("Add the opening hours.");
    await expect(panel.locator(".as-comments__connect"))
      .toHaveText("Ask your AI to read these comments. If it is not connected, connect your AI.");

    const second = await publishNext(first, "<h1>Bike shop, open 9 to 6</h1>");
    const [thread] = await listThreadsOverApi(fixture, first.artifact.id);
    await createReplyOverApi(fixture, {
      artifactId: first.artifact.id,
      body: "Version 2 has the hours.",
      idempotencyKey: crypto.randomUUID(),
      threadId: thread?.id ?? "",
    });
    await expect(previewOf(page).getByRole("heading")).toHaveText("Bike shop, open 9 to 6", {timeout: 20_000});
    const card = panel.getByRole("article").filter({hasText: "Add the opening hours."});
    await expect(card.locator(".as-comment-card__meta")).toContainText("Version 1");
    await expect(card.locator(".as-comment-replies")).toContainText("Version 2 has the hours.");
    await expect(card.locator(".as-comment-replies")).toContainText(agentName);
    await expect(panel.getByRole("tab", {name: "Comments 1"})).toBeVisible();
    await expect(panel.getByText("No open comments on this version.")).toHaveCount(0);
    await noViolations(".as-comment-list");

    // The person answers and resolves it on the new version, and can undo it.
    await card.getByRole("button", {exact: true, name: "Reply"}).click();
    await card.getByRole("textbox", {exact: true, name: "Reply"}).fill("Thanks.");
    await card.getByRole("button", {name: "Post reply"}).click();
    await expect(card.locator(".as-comment-replies")).toContainText("Thanks.");
    await card.getByRole("button", {name: "Resolve"}).click();
    await expect(card).toHaveCount(0);
    await expect(panel.getByRole("tab", {name: "Comments"})).not.toContainText("1");
    expect(await listThreadsOverApi(fixture, first.artifact.id)).toMatchObject([{state: "resolved"}]);
    await panel.getByRole("button", {name: "Undo"}).click();
    await expect(card).toBeVisible();

    // In full screen, the list and the card have it too.
    await page.goto(currentReviewLink(second));
    await barOf(page).getByRole("button", {name: "Comments 1 open"}).click();
    const row = page.locator("[data-comment-row]");
    await expect(row).toContainText("Version 1 · 2 replies");
    await row.click();
    const small = page.locator("#review-page-comment");
    await expect(small).toContainText("Version 2 has the hours.");
    await noViolations("#review-page-comment");
    await small.getByRole("button", {name: "Open version 1"}).click();
    await expect(previewOf(page).getByRole("heading")).toHaveText("Bike shop");
    await expect(card).toHaveAttribute("aria-current", "true");
    await expect(card.getByRole("button", {name: /^Open version/u})).toHaveCount(0);
  });

  test("CMT-031-F: an earlier version shows only its own comments, and a resolved comment does not go to the new version", async ({browser}) => {
    const first = await start(browser, "<h1>Bike shop</h1>");
    const {page} = fixture;
    await comment(first, "Old question.");
    const second = await publishNext(first, "<h1>Bike shop 2</h1>");
    await comment(second, "New question.");
    await page.goto(exactReviewLink(first));
    await showFrame(page);
    const cards = panelOf(page).getByRole("article");
    await expect(cards).toHaveCount(1);
    await expect(cards).toContainText("Old question.");

    await page.goto(currentReviewLink(second));
    await showFrame(page);
    // The comments of the version on the screen come first.
    await expect(cards).toHaveCount(2);
    await expect(cards.first()).toContainText("New question.");
    await cards.last().getByRole("button", {name: "Resolve"}).click();
    await expect(cards).toHaveCount(1);
    await page.reload();
    await expect(cards).toHaveCount(1);
    await expect(cards).toContainText("New question.");
    await page.goto(`${fixture.server.baseUrl}/review?project=${first.artifact.projectId}`);
    await expect(libraryOf(page).getByRole("button", {name: / 1 open comment across versions/u}).first())
      .toBeVisible();
  });

  for (const [milliseconds, anchor] of [[150, textOf("Order tires")], [1_500, firstTask]] as const) {
    test(`CMT-032-B: a comment keeps its place on a text that the page writes after ${milliseconds} ms, with its mark beside the text`, async ({browser}) => {
      const shop = await start(browser, laterPage(milliseconds));
      const {page} = fixture;
      await comment(shop, "Which tires?", anchor);
      await page.goto(currentReviewLink(shop));
      await expect(markerOf(page)).toHaveCount(1);
      const mark = await markerOf(page).boundingBox();
      const list = await previewOf(page).locator("main").boundingBox();
      expect(mark?.x).toBeLessThan((list?.x ?? 0) + (list?.width ?? 0));
      await showFrame(page);
      await expect(panelOf(page).getByRole("article")).toBeVisible();
      await expect(panelOf(page).getByText(unavailable)).toHaveCount(0);
    });
  }

  test("CMT-032-B: the mark of a task in a narrow window is in the free part of its row, and not on the button of the row", async ({browser}) => {
    const shop = await start(browser, `<title>Shop</title>
      <style>li { display: flex; } label { flex: 1; } button { padding: 8px 16px; }</style>
      <main><ul><li><label><input type="checkbox"><span id="task">Order tires</span></label><button type="button">Delete</button></li></ul></main>`);
    const {page} = fixture;
    await page.setViewportSize({height: 400, width: 640});
    await comment(shop, "Which tires?", {htmlAnchor: {selector: "#task", tagName: "SPAN"}, originalText: "Order tires"});
    await page.goto(currentReviewLink(shop));
    await expect(markerOf(page)).toHaveCount(1);
    const mark = await markerOf(page).boundingBox();
    const task = await previewOf(page).locator("#task").boundingBox();
    const button = await previewOf(page).getByRole("button", {name: "Delete"}).boundingBox();
    expect(mark?.x).toBeGreaterThanOrEqual((task?.x ?? 0) + (task?.width ?? 0));
    expect((mark?.x ?? 0) + (mark?.width ?? 0)).toBeLessThanOrEqual(button?.x ?? 0);
  });

  test("CMT-032-F: the mark of a table cell does not go in the next column", async ({browser}) => {
    const shop = await start(browser, `<title>Shop</title>
      <style>main { margin: 40px auto; width: 640px; } table { border-collapse: collapse; width: 100%; } td { padding: 8px 0; }</style>
      <main><table><tbody><tr><td id="day">Monday</td><td>8:00</td><td>18:00</td></tr></tbody></table></main>`);
    const {page} = fixture;
    await comment(shop, "Closed?", {htmlAnchor: {selector: "#day", tagName: "TD"}, originalText: "Monday"});
    await page.goto(currentReviewLink(shop));
    await expect(markerOf(page)).toHaveCount(1);
    const mark = await markerOf(page).boundingBox();
    const table = await previewOf(page).locator("table").boundingBox();
    expect(mark?.x).toBeGreaterThanOrEqual((table?.x ?? 0) + (table?.width ?? 0));
  });

  test("CMT-032-F: a comment on a text that never comes says so, and the mark does not cover another text", async ({browser}) => {
    const shop = await start(browser, `<title>Shop</title><style>main { margin: 40px auto; width: 640px; }</style>
      <main><p id="line"><span id="start">Open</span>, and then many other words come to fill the rest of this line of text</p></main>`);
    const {page} = fixture;
    await comment(shop, "Where is it?", textOf("Order tires"));
    await comment(shop, "When?", textOf("Open"));
    await page.goto(currentReviewLink(shop));
    await expect(markerOf(page)).toHaveCount(1);
    const mark = await markerOf(page).boundingBox();
    const line = await previewOf(page).locator("#line").boundingBox();
    expect(mark?.x).toBeGreaterThan((line?.x ?? 0) + (line?.width ?? 0));
    await showFrame(page);
    await expect(panelOf(page).getByRole("article").filter({hasText: "Where is it?"})).toContainText(unavailable);
    await expect(panelOf(page).getByRole("article").filter({hasText: "When?"})).not.toContainText(unavailable);
  });
});
