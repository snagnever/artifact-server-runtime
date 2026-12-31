import {expect, test, type Page} from "@playwright/test";

import {insertMemberSession} from "../support/member-session.js";
import {currentReviewLink} from "../support/publishing.js";
import {RestrictedAccessClient} from "../support/restricted-access.js";
import {
  type BrowserFixture,
  chooseInMore,
  enterLibrary,
  libraryOf,
  localLogin,
  openInFrame,
  startBrowserFixture,
  stopBrowserFixture,
} from "./browser-fixture.js";
import {htmlFile, publishFiles} from "./review-files-fixture.js";

const heading = (page: Page) =>
  page.frameLocator(".as-artifact-frame").frameLocator("iframe").getByRole("heading");
const bar = (page: Page) => page.getByRole("toolbar", {name: "Artifact viewer controls"});

test.describe("The one link of an artifact", () => {
  let fixture: BrowserFixture;

  test.beforeEach(async ({browser}) => {
    fixture = await startBrowserFixture(browser);
  });

  test.afterEach(async () => stopBrowserFixture(fixture));

  test("AUTH-045: the link opens the file in Review in a browser that had no session", async () => {
    const {page} = fixture;
    const published = await publishFiles(fixture, [
      htmlFile("index.html", "Guide"), htmlFile("notes/birds.html", "Birds"),
    ]);
    await page.goto(`${published.links.artifact}?path=notes%2Fbirds.html&mode=annotate`);
    await expect(heading(page)).toHaveText("Birds");
    await expect(page.getByRole("button", {name: "Add comment"})).toHaveAttribute("aria-pressed", "true");
    const expected = new URL(currentReviewLink(published));
    expected.searchParams.set("mode", "annotate");
    expected.searchParams.set("path", "notes/birds.html");
    expect(Object.fromEntries(new URL(page.url()).searchParams))
      .toEqual(Object.fromEntries(expected.searchParams));
  });

  test("AUTH-045: a person without access gets the same message as for an unknown artifact", async () => {
    const {context, page, server, installation} = fixture;
    const client = await RestrictedAccessClient.start(server, installation);
    const ada = await client.member("Ada", "ada@example.test");
    const ben = await client.member("Ben", "ben@example.test");
    const {artifact} = await client.publish(ada, installation, "Ada's draft", "restricted");
    const cookies = insertMemberSession(installation, ben.memberId ?? "");
    await context.addCookies([
      {name: "artifact_session", url: server.baseUrl, value: cookies.session},
      {name: "artifact_csrf", url: server.baseUrl, value: cookies.csrf},
    ]);
    const message = async (id: string) => {
      await page.goto(`${server.baseUrl}/artifacts/${id}`);
      await expect(page.getByRole("heading", {name: "Artifact unavailable"})).toBeVisible();
      return page.getByRole("main").innerText();
    };
    const refused = await message(artifact.id);
    expect(refused).not.toContain("draft");
    expect(await message("art_00000000-0000-4000-8000-000000000000")).toBe(refused);
    await page.getByRole("link", {name: "View artifacts"}).click();
    await enterLibrary(page);
    await expect(page.getByRole("searchbox", {name: "Search artifacts"})).toBeVisible();
  });

  test("CMT-015: the catalog opens an artifact between the panels, and Back returns to the artifact before", async () => {
    const {page} = fixture;
    await publishFiles(fixture, [htmlFile("index.html", "Birds")], {name: "Birds"});
    await publishFiles(fixture, [htmlFile("index.html", "Tides")], {name: "Tides"});
    await localLogin(fixture);
    const catalog = page.getByRole("complementary", {name: "Artifact catalog"});
    const birds = catalog.getByRole("button", {name: /^Birds/u});
    const showsPanelsAround = async (name: string) => {
      await expect(heading(page)).toHaveText(name);
      await expect(page.getByRole("heading", {exact: true, level: 1, name})).toBeVisible();
      await expect(catalog).toBeVisible();
      await expect(page.getByRole("complementary", {name: "Artifact inspector"})).toBeVisible();
      await expect(bar(page)).toBeHidden();
      await expect(page).not.toHaveURL(/view=focus/u);
    };
    await openInFrame(page, /^Tides/u);
    await showsPanelsAround("Tides");
    await birds.click();
    await showsPanelsAround("Birds");
    await expect(birds).toBeFocused();

    // A second click on the open artifact adds no step to Back.
    await birds.click();
    await page.goBack();
    await showsPanelsAround("Tides");
    await page.goForward();
    await showsPanelsAround("Birds");
    await page.reload();
    await showsPanelsAround("Birds");

    await page.getByRole("button", {name: "Full screen", exact: true}).click();
    await expect(bar(page)).toBeVisible();
    await expect(catalog).toBeHidden();
    await chooseInMore(page, "All artifacts");
    await libraryOf(page).getByRole("button", {name: /^Birds/u}).click();
    await expect(heading(page)).toHaveText("Birds");
    await expect(bar(page)).toBeVisible();
  });

  test("CMT-015: the library of a phone opens an artifact in full screen", async () => {
    const {page} = fixture;
    await publishFiles(fixture, [htmlFile("index.html", "Birds")], {name: "Birds"});
    await publishFiles(fixture, [htmlFile("index.html", "Tides")], {name: "Tides"});
    await page.setViewportSize({height: 760, width: 390});
    await localLogin(fixture);
    const catalog = libraryOf(page);
    await catalog.getByRole("button", {name: /^Birds/u}).click();
    await expect(heading(page)).toHaveText("Birds");
    await expect(bar(page)).toBeVisible();
    await expect(catalog).toBeHidden();
    await expect(page).toHaveURL(/view=focus/u);
    await page.goBack();
    await expect(catalog).toBeVisible();
  });
});
