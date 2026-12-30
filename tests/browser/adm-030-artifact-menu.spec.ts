import {AxeBuilder} from "@axe-core/playwright";
import {expect, type Page, test} from "@playwright/test";

import {currentReviewLink, exactReviewLink, type PublishResponse, publishNew, publishVersion} from "../support/publishing.js";
import {
  type BrowserFixture,
  chooseInHeader,
  chooseInMore,
  localLogin,
  showFrame,
  startBrowserFixture,
  stopBrowserFixture,
} from "./browser-fixture.js";
import {htmlPage, PageDataFixture, previewOf} from "./page-data-fixture.js";

const barOf = (page: Page) => page.getByRole("toolbar", {name: "Artifact viewer controls"});
const panelOf = (page: Page) => page.getByRole("complementary", {name: "Artifact inspector"});
const renameOf = (page: Page) => page.getByRole("dialog", {name: "Rename artifact"});
const shareOf = (page: Page) => page.getByRole("dialog", {name: "Share artifact"});
const moreOf = (page: Page) => page.getByRole("dialog", {name: "Viewer options"});
/** A collection of page data, and who can read it. */
const items = (read: string) => ({read, write: "member"});
const pageOf = (title: string) => `<!doctype html><html lang="en"><title>${title}</title><h1>${title}</h1></html>`;

test.describe("The menu of an artifact, its link, and its versions", () => {
  let fixture: BrowserFixture;
  let guide: PublishResponse;

  test.beforeEach(async ({browser}) => {
    fixture = await startBrowserFixture(browser);
    await localLogin(fixture);
    guide = (await publishNew(fixture.server, fixture.installation, {
      accessSetting: "account_required",
      content: pageOf("Harbor"),
      idempotencyKey: "menu-of-an-artifact",
      name: "Harbor guide",
    })).body;
  });

  test.afterEach(async () => stopBrowserFixture(fixture));

  test("ADM-030-B: on a phone, More changes the name, and More deletes the artifact with a message at the end", async () => {
    const {page} = fixture;
    await page.setViewportSize({height: 915, width: 412});
    await page.goto(currentReviewLink(guide));
    await expect(barOf(page)).toBeVisible();
    await chooseInMore(page, "Rename");
    const name = renameOf(page).getByRole("textbox", {name: "Name of the artifact"});
    await expect(name).toBeFocused();
    await expect(name).toHaveValue("Harbor guide");
    await page.keyboard.type("Tide chart");
    const {violations} = await new AxeBuilder({page}).include(".as-confirm-dialog")
      .withTags(["wcag2a", "wcag2aa", "wcag22aa"]).analyze();
    expect(violations).toEqual([]);
    await page.keyboard.press("Enter");
    await expect(renameOf(page)).toHaveCount(0);
    await expect(page).toHaveTitle(/^Tide chart/u);
    await expect(barOf(page).getByRole("button", {name: "More"})).toBeFocused();

    await chooseInMore(page, "Delete artifact");
    const question = page.getByRole("dialog", {name: "Delete Tide chart?"});
    await question.getByRole("textbox", {name: "Artifact name"}).fill("Tide chart");
    await question.getByRole("button", {name: "Delete artifact"}).click();
    await expect(page.getByRole("status").filter({hasText: "“Tide chart” was deleted."})).toBeVisible();
    await expect(page.getByRole("button", {name: /^Tide chart/u})).toHaveCount(0);
    await page.getByRole("button", {name: "Close message"}).click();
    await expect(page.getByText("was deleted.")).toHaveCount(0);
  });

  test("ADM-030-B: More leads to the data of a page, and only a page with data has that item", async () => {
    const {page} = fixture;
    await page.goto(currentReviewLink(guide));
    await barOf(page).getByRole("button", {name: "More"}).click();
    await expect(moreOf(page).getByRole("button", {name: "Rename"})).toBeVisible();
    await expect(moreOf(page).getByRole("button", {name: "Page data"})).toHaveCount(0);

    const pages = await PageDataFixture.start(fixture);
    const party = await pages.publish([htmlPage("index.html", "<title>Party</title><h1>Party</h1>")], {
      data: {collections: {guests: {read: "member", write: "member"}}}, version: 1,
    });
    await pages.open(party);
    await chooseInHeader(page, "Page data");
    await expect(page.getByRole("tab", {name: "Data"})).toHaveAttribute("aria-selected", "true");
    await expect(panelOf(page).getByText("The page keeps no data.")).toBeVisible();
  });

  test("ADM-030-F: a refused name stays in the dialog with the reason, and Escape changes nothing", async () => {
    const {page} = fixture;
    await page.goto(currentReviewLink(guide));
    await page.route("**/name?*", async (route) => route.abort());
    await chooseInMore(page, "Rename");
    const name = renameOf(page).getByRole("textbox", {name: "Name of the artifact"});
    await name.fill("   ");
    await expect(renameOf(page).getByRole("button", {name: "Save"})).toBeDisabled();
    await name.fill("Tide chart");
    await renameOf(page).getByRole("button", {name: "Save"}).click();
    await expect(renameOf(page).getByRole("alert")).toBeVisible();
    await expect(name).toHaveValue("Tide chart");
    await page.keyboard.press("Escape");
    await expect(renameOf(page)).toHaveCount(0);
    await expect(barOf(page)).toContainText("Harbor guide");
    await chooseInMore(page, "Delete artifact");
    await expect(page.getByRole("dialog", {name: "Delete Harbor guide?"})
      .getByRole("button", {name: "Delete artifact"})).toBeDisabled();
    await page.keyboard.press("Escape");
    await expect(barOf(page)).toContainText("Harbor guide");
  });

  test("ADM-031-B: Share says that the link of a local server opens only on this computer, before and after the save", async () => {
    const {page} = fixture;
    const local = "This link opens only on this computer. It does not open for another person.";
    await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
    await page.goto(currentReviewLink(guide));
    await barOf(page).getByRole("button", {name: "Share"}).click();
    await expect(shareOf(page)).toContainText(local);
    const access = shareOf(page).getByRole("combobox", {name: "Who can open it"});
    await access.selectOption("public_link");
    await expect(shareOf(page)).toContainText(local);
    // The text for a server on the internet says the opposite.
    await expect(shareOf(page)).not.toContainText("Anyone who can reach this server");
    await shareOf(page).getByRole("button", {name: "Save and copy link"}).click();
    await expect(shareOf(page).getByRole("button", {name: "Link copied"})).toBeVisible();
    // The words of the button come back, and the message stays.
    await expect(shareOf(page).getByRole("button", {name: "Copy link"})).toBeVisible();
    await expect(shareOf(page).getByRole("status")).toHaveText("Saved. Link copied.");
    await expect(shareOf(page).locator(".as-share-message")).toHaveText("Saved. Link copied.");
    await expect(shareOf(page)).toContainText(local);
  });

  for (const [collections, text] of [
    [{items: items("member")}, "A person without an account does not see the data."],
    [{items: items("public")}, "A person without an account sees the data, but cannot change it."],
    [
      {items: items("public"), notes: items("manager")},
      "A person without an account sees only a part of the data, and cannot change it.",
    ],
  ] as const) {
    test(`ADM-050-B: Share says before the save: ${text}`, async () => {
      const {page} = fixture;
      const pages = await PageDataFixture.start(fixture);
      const list = await pages.publish(
        [htmlPage("index.html", "<title>List</title><h1>List</h1>")],
        {data: {collections}, version: 1},
      );
      await page.goto(currentReviewLink(list));
      await barOf(page).getByRole("button", {name: "Share"}).click();
      await expect(shareOf(page)).not.toContainText("This page keeps data.");
      await shareOf(page).getByRole("combobox", {name: "Who can open it"}).selectOption("public_link");
      await expect(shareOf(page)).toContainText(`This page keeps data. ${text}`);
      await expect(shareOf(page).getByRole("button", {name: "Save and copy link"})).toBeEnabled();
    });
  }

  test("ADM-050-F: Share says nothing about data for a page without data, and works when the server gives no answer", async () => {
    const {page} = fixture;
    await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
    await page.goto(currentReviewLink(guide));
    await page.route("**/api/v1/artifacts/*/runtime?*", (route) => route.abort());
    await barOf(page).getByRole("button", {name: "Share"}).click();
    await shareOf(page).getByRole("combobox", {name: "Who can open it"}).selectOption("public_link");
    await shareOf(page).getByRole("button", {name: "Save and copy link"}).click();
    await expect(shareOf(page).getByRole("status")).toHaveText("Saved. Link copied.");
    await expect(shareOf(page)).not.toContainText("This page keeps data.");
  });

  test("ADM-031-F: Only me names the person and says that the local agent loses the page", async () => {
    const {page} = fixture;
    const loss = "Your AI cannot open or change the page with this choice.";
    await page.goto(currentReviewLink(guide));
    await barOf(page).getByRole("button", {name: "Share"}).click();
    const access = shareOf(page).getByRole("combobox", {name: "Who can open it"});
    await expect(shareOf(page)).not.toContainText(loss);
    await access.selectOption({label: "Only me"});
    await expect(shareOf(page)).toContainText("Only you and the server administrators can open the link.");
    await expect(shareOf(page)).toContainText(loss);
    await expect(shareOf(page)).not.toContainText("opens only on this computer");
    await shareOf(page).getByRole("button", {exact: true, name: "Save"}).click();
    await expect(shareOf(page)).toContainText("Saved.");
    await expect(shareOf(page)).toContainText(loss);
    // The text is true: the key of the local agent gets no answer about the page.
    const answer = await fetch(
      `${fixture.server.baseUrl}/api/v1/artifacts/${guide.artifact.id}?projectId=prj_default`,
      {headers: {authorization: `Bearer ${fixture.installation.apiToken}`}},
    );
    expect(answer.status).toBe(404);
  });

  test("ADM-032-B: the page shows the version that the person makes current, and History says who sees it", async () => {
    const {page} = fixture;
    const second = await publishVersion(fixture.server, fixture.installation, {
      artifactId: guide.artifact.id,
      content: pageOf("Wrong price"),
      expectedCurrentVersionId: guide.version.id,
      idempotencyKey: "menu-second-version",
    });
    await page.goto(exactReviewLink(second.body));
    await showFrame(page);
    await expect(previewOf(page).getByRole("heading", {name: "Wrong price"})).toBeVisible();
    await page.getByRole("tab", {name: "Details"}).click();
    const row = (number: number) => panelOf(page).getByRole("button", {name: new RegExp(`^Version ${number}`, "u")});
    await expect(row(2)).toContainText("You are viewing");
    await expect(row(2)).toContainText("Everyone sees this one");
    await panelOf(page).getByRole("button", {name: "Use this version"}).click();
    await page.getByRole("dialog", {name: "Use Version 1 as the current version?"})
      .getByRole("button", {name: "Use this version"}).click();
    await expect(row(1)).toContainText("You are viewing");
    await expect(row(1)).toContainText("Everyone sees this one");
    await expect(row(2)).not.toContainText("You are viewing");
    await expect(page.getByRole("button", {name: /View history for v/u})).toHaveCount(0);
    await expect(previewOf(page).getByRole("heading", {name: "Harbor"})).toBeVisible();
  });

  test("ADM-032-F: a canceled change and a refused change keep the version that the person viewed", async () => {
    const {page} = fixture;
    const second = await publishVersion(fixture.server, fixture.installation, {
      artifactId: guide.artifact.id,
      content: pageOf("Second price"),
      expectedCurrentVersionId: guide.version.id,
      idempotencyKey: "refused-second-version",
    });
    await page.goto(exactReviewLink(second.body));
    await showFrame(page);
    await page.getByRole("tab", {name: "Details"}).click();
    const use = panelOf(page).getByRole("button", {name: "Use this version"});
    const question = page.getByRole("dialog", {name: "Use Version 1 as the current version?"});
    const shown = previewOf(page).getByRole("heading", {name: "Second price"});
    await use.click();
    await question.getByRole("button", {name: "Cancel"}).click();
    await expect(shown).toBeVisible();
    await use.click();
    await publishVersion(fixture.server, fixture.installation, {
      artifactId: guide.artifact.id,
      content: pageOf("Third price"),
      expectedCurrentVersionId: second.body.version.id,
      idempotencyKey: "refused-third-version",
    });
    await question.getByRole("button", {name: "Use this version"}).click();
    await expect(page.getByText(/current version changed/u)).toBeVisible();
    await expect(shown).toBeVisible();
    await expect(panelOf(page).getByRole("button", {name: /^Version 2/u})).toContainText("You are viewing");
  });
});
