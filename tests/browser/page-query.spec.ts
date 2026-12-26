import {expect, type Locator, test} from "@playwright/test";

import {
  type BrowserFixture,
  startBrowserFixture,
  stopBrowserFixture,
} from "./browser-fixture.js";
import {htmlPage, PageDataFixture, previewOf} from "./page-data-fixture.js";

const declaration = {
  data: {collections: {tasks: {read: "public", write: "manager"}}},
  version: 1,
};

/** Show the open tasks in the order of their due date, two on each page. */
const taskBoard = htmlPage("index.html", `
  <head><title>Open tasks</title></head>
  <h1>Open tasks</h1><ol id="tasks"></ol>
  <button id="more" type="button">More</button><p id="status"></p>
  <script src="/.artifactserver/runtime.js"></script>
  <script>
    const tasks = window.artifactServer.data.shared("tasks");
    const say = (text) => { document.getElementById("status").textContent = text; };
    let cursor = null;
    const show = async () => {
      const page = await tasks.query({
        cursor,
        limit: 2,
        orderBy: {field: ["due"]},
        where: [{field: ["status"], op: "eq", value: "open"}],
      });
      for (const {id} of page.documents) {
        const item = document.createElement("li");
        item.textContent = id;
        document.getElementById("tasks").append(item);
      }
      cursor = page.nextCursor;
      document.getElementById("more").hidden = cursor === null;
      const invalid = tasks.query({where: [{field: ["due"], op: "like", value: 1}]});
      say(await invalid.then(() => "accepted", ({code}) => code));
    };
    const start = () => show().catch(({code}) => say("Error: " + code));
    document.getElementById("more").addEventListener("click", start);
    start();
  </script>`);

/** The page reads its second page of documents after a click. */
async function expectTasks(body: Locator): Promise<void> {
  await expect(body.getByRole("listitem")).toHaveText(["order", "sell"]);
  await expect(body.locator("#status")).toHaveText("invalid_request");
  await body.getByRole("button", {name: "More"}).click();
  await expect(body.getByRole("listitem")).toHaveText(["order", "sell", "paint"]);
  await expect(body.getByRole("button", {name: "More"})).toBeHidden();
}

test.describe("A page that queries its documents", () => {
  let fixture: BrowserFixture;
  let pages: PageDataFixture;

  test.beforeEach(async ({browser}) => {
    fixture = await startBrowserFixture(browser);
    pages = await PageDataFixture.start(fixture);
  });

  test.afterEach(async () => stopBrowserFixture(fixture));

  test("RTM-008: a page shows filtered and sorted documents in Review and in the public viewer", async ({browser}) => {
    const published = await pages.publish([taskBoard], declaration, "public_link");
    const tasks = [
      ["paint", {due: "2027-03-01", status: "open"}],
      ["order", {due: "2027-01-01", status: "open"}],
      ["measure", {due: "2027-02-01", status: "done"}],
      ["sell", {due: "2027-02-01", status: "open"}],
    ] as const;
    await Promise.all(tasks.map(async ([id, value]) => {
      const written = await fetch(
        `${fixture.server.baseUrl}/api/v1/artifacts/${published.artifact.id}/data/shared/tasks/${id}`,
        {
          body: JSON.stringify({expectedRevision: 0, value}),
          headers: {
            Authorization: `Bearer ${fixture.installation.apiToken}`,
            "Content-Type": "application/json",
          },
          method: "PUT",
        },
      );
      expect(written.status).toBe(200);
    }));
    await pages.signIn("Bia Souza", "bia@example.test");
    await pages.open(published);
    await fixture.page.getByRole("button", {exact: true, name: "Allow"}).click();
    await expectTasks(previewOf(fixture.page).locator("body"));

    const visitor = await browser.newContext();
    try {
      const page = await visitor.newPage();
      await page.goto(`${fixture.server.baseUrl}/artifacts/${published.artifact.id}`);
      await expectTasks(page.frameLocator("body > iframe").locator("body"));
    } finally {
      await visitor.close();
    }
  });
});
