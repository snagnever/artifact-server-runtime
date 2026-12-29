import {expect, type Page, test} from "@playwright/test";

import type {PublishResponse} from "../support/publishing.js";
import {
  type BrowserFixture,
  chooseInMore,
  localLogin,
  startBrowserFixture,
  stopBrowserFixture,
} from "./browser-fixture.js";
import {htmlPage, PageDataFixture, pollDeclaration, previewOf} from "./page-data-fixture.js";
import {publishFiles} from "./review-files-fixture.js";

/** A page with tabs that its `#name` selects, as many agents write them. */
const tabsPage = (number: number) => htmlPage("index.html", `
  <title>Report</title>
  <script>window.firstHash = location.hash; window.events = 0;</script>
  <nav><a href="#sales">Sales</a> <a href="#costs">Costs</a></nav>
  <h1 id="tab"></h1><p id="facts"></p>
  <div style="height: 2000px"></div><h2 id="total cost">Total ${number}</h2><div style="height: 2000px"></div>
  <script>
    const show = () => { document.getElementById("tab").textContent = location.hash.slice(1) || "start"; };
    addEventListener("hashchange", () => { window.events += 1; show(); });
    show();
    document.getElementById("facts").textContent = window.firstHash;
    addEventListener("load", () => setTimeout(() => {
      document.getElementById("facts").textContent += " " + window.events;
    }, 100));
  </script>`);

function fragmentOf(page: Page): string {
  return new URL(page.url()).hash;
}

test.describe("The name of a view in the address", () => {
  let fixture: BrowserFixture;

  test.beforeEach(async ({browser}) => {
    fixture = await startBrowserFixture(browser);
    await localLogin(fixture);
  });
  test.afterEach(async () => {
    await stopBrowserFixture(fixture);
  });

  const address = ({artifact}: PublishResponse, name: string): string =>
    `${fixture.server.baseUrl}/artifacts/${artifact.id}${name}`;

  test("RTM-030-B: a page opens at the name of the Review address, and the address follows the view of the page", async () => {
    const {page} = fixture;
    const first = await publishFiles(fixture, [tabsPage(1)], {mode: "interact"});
    const preview = previewOf(page);
    const tab = preview.locator("#tab");
    await fixture.context.grantPermissions(["clipboard-read", "clipboard-write"], {origin: fixture.server.baseUrl});
    await page.goto(address(first, "#costs"));
    await expect(tab).toHaveText("costs");
    // The first script of the page has the name, and no event occurs.
    await expect(preview.locator("#facts")).toHaveText("#costs 0");
    expect(fragmentOf(page)).toBe("#costs");
    // The link of Share opens the same view.
    await page.getByRole("button", {name: "Share"}).click();
    await page.getByRole("button", {name: "Copy link", exact: true}).click();
    await expect(page.getByRole("button", {name: "Link copied"})).toBeVisible();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(address(first, "#costs"));
    await page.getByRole("button", {name: "Close Share"}).click();

    await preview.getByRole("link", {name: "Sales"}).click();
    await expect(tab).toHaveText("sales");
    await expect.poll(() => fragmentOf(page)).toBe("#sales");
    await page.goBack();
    await expect(tab).toHaveText("costs");
    await expect.poll(() => fragmentOf(page)).toBe("#costs");
    await page.reload();
    await expect(tab).toHaveText("costs");

    // The person changes the name in the address, and the page stays open.
    await preview.locator("body").evaluate(() => { document.title = "kept"; });
    await page.evaluate(() => { window.location.hash = "#total%20cost"; });
    await expect(preview.getByRole("heading", {name: "Total 1"})).toBeInViewport();
    expect(await preview.locator("body").evaluate(() => document.title)).toBe("kept");

    // A new version opens at the same place.
    await publishFiles(fixture, [tabsPage(2)], {previous: first});
    await expect(preview.getByRole("heading", {name: "Total 2"})).toBeInViewport({timeout: 20_000});
    expect(fragmentOf(page)).toBe("#total%20cost");

    // The window of the application and the public viewer give the name too.
    await page.goto(`${fixture.server.baseUrl}/app/${first.artifact.id}?project=${first.artifact.projectId}#sales`);
    await expect(tab).toHaveText("sales");
    expect(fragmentOf(page)).toBe("#sales");
    const pages = await PageDataFixture.start(fixture);
    const shared = await pages.publish([tabsPage(1)], {
      ...pollDeclaration,
      data: {collections: {votes: {read: "public", write: "author"}}},
    }, "public_link");
    await page.goto(`${fixture.server.baseUrl}/view/${shared.artifact.id}#costs`);
    const viewed = page.frameLocator("body > iframe").locator("#tab");
    await expect(viewed).toHaveText("costs");
    await page.evaluate(() => { window.location.hash = "#sales"; });
    await expect(viewed).toHaveText("sales");
  });

  test("RTM-030-F: another file and a name that is not valid open at the start, and a name cannot add code to the page", async () => {
    const {page} = fixture;
    const published = await publishFiles(fixture, [
      tabsPage(1),
      htmlPage("other.html", "<title>Other</title><h1 id=tab></h1><script>tab.textContent = 'other ' + location.hash</script>"),
    ], {mode: "interact"});
    const tab = previewOf(page).locator("#tab");
    const code = "</script><script>window.attacked=1</script>";
    await page.goto(address(published, `#${code}`));
    await expect(tab).toContainText("script");
    expect(await previewOf(page).locator("body").evaluate(() => "attacked" in window)).toBe(false);
    await page.goto(address(published, `#${"a".repeat(2_100)}`));
    await expect(tab).toHaveText("start");

    await page.goto(address(published, "#costs"));
    await expect(tab).toHaveText("costs");
    await chooseInMore(page, "All artifacts");
    await expect(tab).toHaveText("costs");
    expect(fragmentOf(page)).toBe("#costs");
    await page.getByRole("tab", {name: "Details"}).click();
    await page.locator(".as-file-list button").filter({hasText: "other.html"}).click();
    await expect(tab).toHaveText("other ");
    expect(fragmentOf(page)).toBe("");
    await page.goBack();
    await expect(tab).toHaveText("costs");
  });
});
