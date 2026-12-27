import {expect, test} from "@playwright/test";

import {
  localLogin,
  openAdvanced,
  startBrowserFixture,
  stopBrowserFixture,
  type BrowserFixture,
} from "./browser-fixture.js";
import {htmlPage, PageDataFixture, previewOf} from "./page-data-fixture.js";

const declaration = {
  capabilities: {profile: {}},
  data: {
    collections: {
      "boards/{board}/cards": {read: "public", write: "author"},
      "staff": {read: "manager", write: "manager"},
    },
  },
  version: 2,
};

/** Write one card and one manager document, and show each answer. */
const board = htmlPage("index.html", `
  <head><title>Board</title><script src="/.artifactserver/runtime.js"></script></head>
  <h1>Board</h1>
  <ul><li id="who"></li><li id="role"></li><li id="cards"></li><li id="staff"></li>
    <li id="other"></li><li id="invalid"></li></ul>
  <button id="add" type="button">Add a card</button>
  <script>
    const {data, profile} = window.artifactServer;
    const show = async (id, read) => {
      const text = await read().catch(({code}) => "Error: " + code);
      document.getElementById(id).textContent = text;
    };
    const cards = data.shared("boards/roadmap/cards");
    const titles = async () =>
      (await cards.list()).documents.map(({id}) => id).join(", ") || "none";
    (async () => {
      await show("who", async () => "manager: " + (await data.whoami()).manager);
      await show("role", async () => (await profile.me()).role);
      await show("staff", async () =>
        "staff: " + (await data.shared("staff").list()).documents.length);
      await show("other", async () => (await data.shared("boards/roadmap/lists").list()) && "ok");
      await show("invalid", async () => (await data.shared("boards/../cards").list()) && "ok");
      await show("cards", titles);
    })();
    document.getElementById("add").addEventListener("click", () =>
      show("cards", async () => {
        const {documents} = await cards.query({limit: 100});
        await cards.set("card-" + (documents.length + 1), {done: false});
        return titles();
      }));
  </script>`);

test.describe("Nested collections and roles in Review", () => {
  let fixture: BrowserFixture;
  let pages: PageDataFixture;

  test.beforeEach(async ({browser}) => {
    fixture = await startBrowserFixture(browser);
    pages = await PageDataFixture.start(fixture);
  });

  test.afterEach(() => stopBrowserFixture(fixture));

  test("RTM-010: a manager views a page as a member until the manager ends it, and the page gets the rules of a member", async () => {
    const {page} = fixture;
    await localLogin(fixture);
    const published = await pages.publish([board], declaration, "public_link");
    await pages.open(published);
    await page.getByRole("region", {name: "Data request"})
      .getByRole("button", {exact: true, name: "Allow"}).click();
    const shows = async (expected: Readonly<Record<string, string>>) => {
      const preview = previewOf(page);
      await Promise.all(Object.entries(expected).map(([id, text]) =>
        expect(preview.locator(`#${id}`)).toHaveText(text)
      ));
    };
    const same = {invalid: "Error: invalid_request", other: "Error: not_declared"};
    await shows({...same, cards: "none", role: "manager", staff: "staff: 0", who: "manager: true"});
    await previewOf(page).getByRole("button", {name: "Add a card"}).click();
    await shows({cards: "card-1"});

    const openInspector = page.getByRole("button", {name: "Open inspector"});
    if (await openInspector.isVisible()) await openInspector.click();
    await page.getByRole("tab", {name: "Details"}).click();
    await openAdvanced(page.getByRole("tabpanel", {name: "Details"}));
    await page.getByRole("button", {exact: true, name: "View as member"}).click();
    const notice = page.getByRole("region", {name: "View as member"});
    await expect(notice).toContainText("You use this page as a member.");
    await shows({
      ...same,
      cards: "card-1",
      role: "member",
      staff: "Error: access_denied",
      who: "manager: false",
    });
    // A write that the lower role allows is real.
    await previewOf(page).getByRole("button", {name: "Add a card"}).click();
    await shows({cards: "card-1, card-2"});
    expect(await pages.documents(published, "boards/roadmap/cards"))
      .toMatchObject([{id: "card-1"}, {id: "card-2"}]);
    await expect(notice).toBeVisible();

    await notice.getByRole("button", {name: "Stop viewing as member"}).click();
    await expect(notice).toHaveCount(0);
    await shows({cards: "card-1, card-2", staff: "staff: 0", who: "manager: true"});
  });

  test("RTM-010: a member has no control for a role, and the public viewer reads a nested collection", async ({browser}) => {
    const {page} = fixture;
    await pages.signIn("Ada Voter", "ada@example.test");
    const published = await pages.publish([board], declaration, "public_link");
    await pages.open(published);
    await page.getByRole("region", {name: "Data request"})
      .getByRole("button", {exact: true, name: "Allow"}).click();
    await expect(previewOf(page).locator("#staff")).toHaveText("Error: access_denied");
    await previewOf(page).getByRole("button", {name: "Add a card"}).click();
    await expect(previewOf(page).locator("#cards")).toHaveText("card-1");
    const openInspector = page.getByRole("button", {name: "Open inspector"});
    if (await openInspector.isVisible()) await openInspector.click();
    await page.getByRole("tab", {name: "Details"}).click();
    await page.getByRole("button", {name: "See and change"}).click();
    await expect(page.getByText("boards/{board}/cards")).toBeVisible();
    await openAdvanced(page.getByRole("tabpanel", {name: "Details"}));
    await expect(page.getByRole("button", {name: "View as member"})).toHaveCount(0);

    const context = await browser.newContext();
    try {
      const visitor = await context.newPage();
      await visitor.goto(`${fixture.server.baseUrl}/view/${published.artifact.id}`);
      const viewed = visitor.frameLocator("iframe");
      await expect(viewed.locator("#cards")).toHaveText("card-1");
      await expect(viewed.locator("#staff")).toHaveText("Error: access_denied");
      await expect(viewed.locator("#who")).toHaveText("manager: false");
    } finally {
      await context.close();
    }
  });
});
