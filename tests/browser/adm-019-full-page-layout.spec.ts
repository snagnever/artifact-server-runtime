import {expect, type Page, test} from "@playwright/test";

import type {PublishResponse} from "../support/publishing.js";
import {
  type BrowserFixture,
  chooseInMore,
  libraryOf,
  openInFrame,
  showFrame,
  startBrowserFixture,
  stopBrowserFixture,
} from "./browser-fixture.js";
import {htmlPage, PageDataFixture, previewOf} from "./page-data-fixture.js";
import {htmlFile, publishFiles} from "./review-files-fixture.js";

const guests = {data: {collections: {guests: {read: "member", write: "member"}}}, version: 1};

const barOf = (page: Page) => page.getByRole("toolbar", {name: "Artifact viewer controls"});
const listOf = (page: Page) => page.getByRole("complementary", {name: "Artifact catalog"});
const panelOf = (page: Page) => page.getByRole("complementary", {name: "Artifact inspector"});
const headerOf = (page: Page) => page.locator(".as-preview-header");
const peekOf = (page: Page) => page.locator(".as-home__page");
const peekedPageOf = (page: Page) => peekOf(page).locator("iframe").contentFrame().frameLocator("iframe");

test.describe("The layout of Review", () => {
  let fixture: BrowserFixture;
  let pages: PageDataFixture;
  let guide: PublishResponse;
  let party: PublishResponse;

  test.beforeEach(async ({browser}) => {
    fixture = await startBrowserFixture(browser);
    pages = await PageDataFixture.start(fixture);
    const first = await publishFiles(fixture, [htmlFile("index.html", "First guide")], {
      mode: "interact", name: "Harbor guide",
    });
    guide = await publishFiles(fixture, [
      htmlFile("index.html", "Harbor guide"), htmlFile("maps.html", "Harbor maps"),
    ], {previous: first});
    party = await publishFiles(fixture, [htmlFile("index.html", "Boat party")], {
      access: "public_link", mode: "interact", name: "Boat party",
    });
    await pages.declare(party, guests);
    const ben = await pages.client.member("Ben Guest", "ben@example.test");
    const stored = await pages.client.api(
      ben, "PUT", `/api/v1/artifacts/${party.artifact.id}/data/shared/guests/ana`,
      {expectedRevision: 0, value: {name: "Ana", people: 2}},
    );
    expect(stored.status).toBe(200);
  });

  test.afterEach(async () => {
    await stopBrowserFixture(fixture);
  });

  const openLibrary = () => fixture.page.goto(`${fixture.server.baseUrl}/review?project=prj_default`);

  test("ADM-019-B: the library leads to a page in the complete window, and the page gets a list and one panel", async () => {
    const {page} = fixture;
    await openLibrary();
    await expect(peekedPageOf(page).getByRole("heading", {name: "Boat party"})).toBeVisible();
    await libraryOf(page).getByRole("button", {name: /^Harbor guide/u}).hover();
    await expect(peekedPageOf(page).getByRole("heading", {name: "Harbor guide"})).toBeVisible();

    await libraryOf(page).getByRole("button", {name: /^Boat party/u}).click();
    await expect(previewOf(page).getByRole("heading", {name: "Boat party"})).toBeVisible();
    await expect(page.locator(".as-preview-panel__body")).toHaveCSS("width", "1280px");
    await expect(page.locator(".as-preview-panel__body")).toHaveCSS("height", "720px");
    await expect(barOf(page)).toContainText("Boat party");
    await expect(barOf(page).getByRole("button", {name: "Who can open it: Public"})).toBeVisible();
    // Only More has Details, so the bar takes less of the page.
    await expect(barOf(page).getByRole("button", {name: "Details"})).toHaveCount(0);
    await chooseInMore(page, "Details");
    await expect(page.getByRole("tab", {name: "Details"})).toHaveAttribute("aria-selected", "true");
    await page.getByRole("button", {exact: true, name: "Full screen"}).click();

    await showFrame(page);
    await expect(listOf(page)).toBeVisible();
    await expect(previewOf(page).getByRole("heading", {name: "Boat party"})).toBeVisible();
    await expect(panelOf(page).getByRole("tab")).toHaveText([/^Comments/u, "Data", "Details"]);
    await page.getByRole("tab", {name: "Data"}).click();
    await expect(panelOf(page).getByText("The page keeps 1 record.")).toBeVisible();
    await expect(panelOf(page).getByRole("listitem")).toContainText("Ana");

    await listOf(page).getByRole("button", {name: /^Harbor guide/u}).click();
    await expect(previewOf(page).getByRole("heading", {name: "Harbor guide"})).toBeVisible();
    const fullScreen = page.getByRole("button", {exact: true, name: "Full screen"});
    await fullScreen.click();
    await chooseInMore(page, "Version history");
    await expect(page.getByRole("tab", {name: "Details"})).toHaveAttribute("aria-selected", "true");
    await expect(panelOf(page).getByRole("heading", {exact: true, name: "History"})).toBeFocused();
    await fullScreen.click();
    await chooseInMore(page, "View files");
    await expect(panelOf(page).getByRole("heading", {exact: true, name: "Files"})).toBeFocused();

    await page.getByRole("button", {name: "Close inspector"}).click();
    await expect(panelOf(page)).toBeHidden();
    await page.getByRole("button", {name: "Collapse artifact catalog"}).click();
    await expect(listOf(page)).toBeHidden();
    await expect(previewOf(page).getByRole("heading", {name: "Harbor guide"})).toBeVisible();
  });

  test("ADM-019-B: the list beside a page has a search and thumbnails, and a narrow panel has icons for the closed tabs", async () => {
    const {page} = fixture;
    await openLibrary();
    await openInFrame(page, /^Boat party/u);
    const list = listOf(page);
    await list.getByRole("searchbox", {name: "Search artifacts"}).fill("Harbor");
    await expect(list.getByRole("button", {name: /^Boat party/u})).toHaveCount(0);
    await expect(list.getByRole("button", {name: /^Harbor guide/u})).toBeVisible();
    await list.getByRole("searchbox", {name: "Search artifacts"}).fill("");
    await expect(list.getByRole("button", {name: /^Boat party/u})).toBeVisible();

    const thumbnails = list.getByRole("button", {name: "Thumbnails"});
    await expect(list.getByRole("button", {name: "Icons"})).toHaveAttribute("aria-pressed", "true");
    await expect(list.locator(".as-thumbnail")).toHaveCount(0);
    await thumbnails.click();
    await expect(list.locator('.as-thumbnail[data-kind="page"]')).toHaveCount(2);
    await page.reload();
    await expect(thumbnails).toHaveAttribute("aria-pressed", "true");
    await expect(list.locator('.as-thumbnail[data-kind="page"]')).toHaveCount(2);

    const nameOf = (tab: string) => page.getByRole("tab", {name: tab}).getByText(tab, {exact: true});
    await expect(nameOf("Comments")).toBeVisible();
    await expect(nameOf("Details")).toBeVisible();
    await page.getByRole("separator", {name: "Artifact inspector width"}).press("Home");
    await expect(panelOf(page)).toHaveCSS("width", "240px");
    await expect(nameOf("Comments")).toBeVisible();
    await expect(nameOf("Details")).toBeHidden();
    await page.getByRole("tab", {name: "Details"}).click();
    await expect(nameOf("Details")).toBeVisible();
    await expect(nameOf("Comments")).toBeHidden();
  });

  test("ADM-019-F: the library opens nothing by itself, and the page beside the list gets no input and no data", async () => {
    const {page} = fixture;
    const requests: string[] = [];
    page.on("request", (request) => requests.push(new URL(request.url()).pathname));
    await openLibrary();
    await expect(peekedPageOf(page).getByRole("heading", {name: "Boat party"})).toBeVisible();
    await expect(peekOf(page)).toHaveAttribute("inert");
    await expect(barOf(page)).toHaveCount(0);
    await expect(page).toHaveURL(`${fixture.server.baseUrl}/review?project=prj_default`);
    expect(requests.filter((path) => /\/(?:data|people|presence|runtime|stored-data|views)(?:\/|$)/u.test(path))).toEqual([]);

    await page.goto(`${fixture.server.baseUrl}/review?project=prj_default&artifact=${guide.artifact.id}`);
    await expect(headerOf(page).getByRole("heading", {name: "Harbor guide"})).toBeVisible();
    await expect(headerOf(page)).not.toContainText("Version");
    await page.getByRole("tab", {name: "Details"}).click();
    await panelOf(page).getByRole("button", {name: /^Version 1/u}).click();
    await expect(headerOf(page)).toContainText("Version 1");
    await expect(headerOf(page)).toContainText("Past");
  });

  test("ADM-019-F: a page beside the list keeps its text for loading, and does not show an error for its data", async () => {
    const {page} = fixture;
    const poll = await pages.publish([htmlPage("index.html", `
      <script src="/.artifactserver/runtime.js"></script>
      <h1>Lunch poll</h1><p id="state">Loading</p>
      <script>
        const show = (text) => { document.getElementById("state").textContent = text; };
        window.artifactServer.data.shared("guests").list()
          .then(() => show("Ready"), (error) => show("Error: " + error.code));
      </script>`)], guests);
    await openLibrary();
    const peeked = peekedPageOf(page);
    await expect(peeked.getByRole("heading", {name: "Lunch poll"})).toBeVisible();
    // The page of a refused connection has its error in a moment.
    await page.waitForTimeout(500);
    await expect(peeked.locator("#state")).toHaveText("Loading");
    const opened = await pages.open(poll);
    await page.getByRole("button", {exact: true, name: "Allow"}).click();
    await expect(opened.locator("#state")).toHaveText("Ready");
  });

  test("ADM-019-F: the Data tab leaves with the page that has data, and a member without the right has no Data tab", async () => {
    const {page} = fixture;
    await pages.open(party);
    await page.getByRole("tab", {name: "Data"}).click();
    await expect(panelOf(page).getByText("The page keeps 1 record.")).toBeVisible();
    await listOf(page).getByRole("button", {name: /^Harbor guide/u}).click();
    await expect(previewOf(page).getByRole("heading", {name: "Harbor guide"})).toBeVisible();
    await expect(page.getByRole("tab", {name: "Data"})).toHaveCount(0);
    await expect(page.getByRole("tab", {selected: true})).toBeVisible();

    await pages.signIn("Cara Member", "cara@example.test");
    await pages.open(party);
    await page.getByRole("tab", {name: "Details"}).click();
    await expect(page.getByRole("heading", {name: "Page permission"})).toBeVisible();
    await expect(page.getByRole("tab", {name: "Data"})).toHaveCount(0);
  });
});
