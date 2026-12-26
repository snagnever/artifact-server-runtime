import {expect, type FrameLocator, type Page, test} from "@playwright/test";
import {z} from "zod";

import {startTestServer} from "../support/runtime-harness.js";
import {
  type BrowserFixture,
  startBrowserFixture,
  stopBrowserFixture,
} from "./browser-fixture.js";
import {htmlPage, PageDataFixture, previewOf} from "./page-data-fixture.js";

const declaration = {
  data: {
    collections: {
      cards: {read: "public", write: "member"},
      votes: {read: "member", write: "member"},
    },
    personal: true,
  },
  version: 1,
};

/** Show the open cards in the order of their titles, without a second read. */
const board = htmlPage("index.html", `
  <head><title>Live board</title><script src="/.artifactserver/runtime.js"></script></head>
  <h1>Live board</h1>
  <p id="cards">loading</p><p id="updates"></p><p id="ended"></p><p id="many"></p>
  <button id="add" type="button">Add</button>
  <button id="rename" type="button">Rename</button>
  <button id="close" type="button">Close</button>
  <button id="delete" type="button">Delete</button>
  <button id="stop" type="button">Stop</button>
  <button id="fill" type="button">Watch 25 collections</button>
  <script>
    const {shared} = window.artifactServer.data;
    const cards = shared("cards");
    const show = (id, text) => { document.getElementById(id).textContent = text; };
    let updates = 0;
    const stop = cards.watch(
      {
        orderBy: {field: ["title"]},
        where: [{field: ["open"], op: "eq", value: true}],
      },
      ({documents}) => {
        updates += 1;
        show("updates", String(updates));
        show("cards", documents.map(({value}) => value.title).join(", ") || "none");
      },
      ({code}) => show("ended", "Ended: " + code),
    );
    const actions = {
      add: () => cards.set("first", {open: true, title: "Paint"}),
      close: () => cards.merge("second", {open: false}),
      delete: () => cards.delete("first"),
      fill: async () => {
        const codes = [];
        const watches = Array.from({length: 25}, () => shared("votes").watch(
          {limit: 1},
          () => {},
          ({code}) => { codes.push(code); show("many", codes.join(" ")); },
        ));
        await shared("votes").list();
        for (const end of watches) end();
        shared("votes").watch({}, ({documents}) => show("many", "votes: " + documents.length));
      },
      rename: () => cards.set("second", {open: true, title: "Clean"}),
      stop,
    };
    for (const [id, act] of Object.entries(actions)) {
      document.getElementById(id).addEventListener("click", act);
    }
  </script>`);

const runtimeSchema = z.object({declarationHash: z.string()}).loose();

const allow = (page: Page) =>
  page.getByRole("region", {name: "Data request"})
    .getByRole("button", {exact: true, name: "Allow"}).click();

const act = (preview: FrameLocator, name: string) =>
  preview.getByRole("button", {exact: true, name}).click();

test.describe("Live updates of page data", () => {
  let fixture: BrowserFixture;
  let pages: PageDataFixture;

  test.beforeEach(async ({browser}) => {
    fixture = await startBrowserFixture(browser);
    pages = await PageDataFixture.start(fixture);
  });

  test.afterEach(() => stopBrowserFixture(fixture));

  test("RTM-012-B: two browsers on two servers and a public visitor show each new, changed, and deleted document without a reload", async ({browser}) => {
    const {installation, page} = fixture;
    await pages.signIn("Ada Editor", "ada@example.test");
    const published = await pages.publish([board], declaration, "public_link");
    const ada = await pages.open(published);
    await allow(page);
    await expect(ada.locator("#cards")).toHaveText("none");

    const secondServer = await startTestServer(installation);
    const [otherContext, publicContext] = await Promise.all([
      browser.newContext(),
      browser.newContext(),
    ]);
    try {
      await pages.signIn("Ben Editor", "ben@example.test", otherContext);
      const otherPage = await otherContext.newPage();
      await otherPage.goto(
        `${secondServer.baseUrl}/review?project=${published.artifact.projectId}&artifact=${published.artifact.id}`,
      );
      const ben = previewOf(otherPage);
      await allow(otherPage);
      await expect(ben.locator("#cards")).toHaveText("none");
      const visitorPage = await publicContext.newPage();
      await visitorPage.goto(`${secondServer.baseUrl}/view/${published.artifact.id}`);
      const visitor = visitorPage.frameLocator("iframe");
      await expect(visitor.locator("#cards")).toHaveText("none");

      await act(ada, "Add");
      await expect(ben.locator("#cards")).toHaveText("Paint");
      await expect(ada.locator("#cards")).toHaveText("Paint");
      await act(ben, "Rename");
      await expect(ada.locator("#cards")).toHaveText("Clean, Paint");
      await act(ada, "Delete");
      await expect(ben.locator("#cards")).toHaveText("Clean");
      // The changed document no longer matches the query.
      await act(ben, "Close");
      await expect(ada.locator("#cards")).toHaveText("none");
      await act(ben, "Rename");
      await expect(ada.locator("#cards")).toHaveText("Clean");
      // The public viewer reads the changes every 10 seconds.
      await expect(visitor.locator("#cards")).toHaveText("Clean", {timeout: 15_000});

      await act(ben, "Stop");
      const updates = await ben.locator("#updates").textContent();
      await act(ada, "Add");
      await expect(ada.locator("#cards")).toHaveText("Clean, Paint");
      await act(ada, "Delete");
      await expect(ada.locator("#cards")).toHaveText("Clean");
      await expect(ben.locator("#updates")).toHaveText(updates ?? "");
    } finally {
      await otherContext.close();
      await publicContext.close();
      await secondServer.stop();
    }
  });

  test("RTM-012-F: a person without the consent, the access, or the session gets no later change, and a page has at most 20 watches", async ({browser}) => {
    const {page, server} = fixture;
    const ada = await pages.signIn("Ada Editor", "ada@example.test");
    const published = await pages.publish([board], declaration);
    const contexts = await Promise.all([browser.newContext(), browser.newContext()]);
    try {
      const readers = await Promise.all(["Ben", "Cyd"].map(async (name, index) => {
        const context = contexts[index];
        if (context === undefined) throw new Error("A context is missing.");
        const member = await pages.signIn(name, `${name}@example.test`, context);
        const readerPage = await context.newPage();
        await readerPage.goto(
          `${server.baseUrl}/review?project=${published.artifact.projectId}&artifact=${published.artifact.id}`,
        );
        await allow(readerPage);
        const preview = previewOf(readerPage);
        await expect(preview.locator("#cards")).toHaveText("none");
        return {member, preview, readerPage};
      }));
      const [ben, cyd] = readers;
      if (ben === undefined || cyd === undefined) throw new Error("A reader is missing.");
      const preview = await pages.open(published);
      await allow(page);
      await expect(preview.locator("#cards")).toHaveText("none");

      // The first watch of the page and 19 others fit.
      await act(preview, "Watch 25 collections");
      await expect(preview.locator("#many")).toHaveText("votes: 0");

      const root = `/api/v1/artifacts/${published.artifact.id}`;
      const refused = await pages.client.api(ben.member.actor, "PUT", `${root}/runtime/consent`, {
        declarationHash: await declarationHash(pages, published.artifact.id),
        granted: false,
      });
      expect(refused.status).toBe(200);
      const loggedOut = await pages.client.api(cyd.member.actor, "POST", "/api/v1/session/logout");
      expect(loggedOut.status).toBe(204);
      const changesAfterLogout: number[] = [];
      cyd.readerPage.on("response", (response) => {
        if (response.url().includes("/data/changes")) changesAfterLogout.push(response.status());
      });
      await act(preview, "Add");
      await expect(preview.locator("#cards")).toHaveText("Paint");
      await expect(ben.preview.locator("#ended")).toHaveText("Ended: consent_required");
      await expect(ben.preview.locator("#cards")).toHaveText("none");

      const restricted = await pages.client.api(
        pages.client.administrator,
        "PATCH",
        `${root}/access`,
        {
          accessSetting: "restricted",
          expectedCurrentVersionId: published.version.id,
        },
      );
      expect(restricted.status).toBe(200);
      expect((await pages.client.api(ada.actor, "GET", root)).status).toBe(404);
      const written = await pages.client.api(
        pages.client.administrator,
        "PUT",
        `${root}/data/shared/cards/secret`,
        {value: {open: true, title: "Secret"}},
      );
      expect([200, 403]).toContain(written.status);
      await expect(preview.locator("#ended")).toHaveText("Ended: unavailable", {timeout: 30_000});
      await expect(preview.locator("#cards")).toHaveText("Paint");
      // Review signs in again without the member, so the page has no document.
      await expect(cyd.preview.locator("#cards")).not.toHaveText("Paint");
      expect(changesAfterLogout.every((status) => status !== 200)).toBe(true);
      expect(changesAfterLogout).toContain(401);
    } finally {
      await Promise.all(contexts.map((context) => context.close()));
    }
  });

  test("RTM-012: Review sends no request while its tab is hidden, and shows the changes when the tab is visible again", async () => {
    const {page} = fixture;
    // Chromium without a window never hides a tab, so the test sets the state.
    await page.addInitScript(() => {
      let hidden = false;
      Object.defineProperty(document, "hidden", {get: () => hidden});
      window.addEventListener("test-visibility", () => {
        hidden = !hidden;
        document.dispatchEvent(new Event("visibilitychange"));
      });
    });
    await pages.signIn("Ada Editor", "ada@example.test");
    const published = await pages.publish([board], declaration);
    const preview = await pages.open(published);
    await allow(page);
    await expect(preview.locator("#cards")).toHaveText("none");
    const toggle = () =>
      page.evaluate(() => window.dispatchEvent(new Event("test-visibility")));

    await expect(preview.locator("#updates")).toHaveText("1");
    await toggle();
    // A request that already waits ends now, and no other one starts.
    await page.waitForTimeout(1_500);
    const requests: string[] = [];
    page.on("request", (request) => {
      if (request.url().includes("/data/changes")) requests.push(request.url());
    });
    await act(preview, "Add");
    await expect.poll(() => pages.documents(published, "cards")).toHaveLength(1);
    await page.waitForTimeout(2_500);
    expect(requests).toEqual([]);
    await expect(preview.locator("#updates")).toHaveText("1");
    await toggle();
    await expect(preview.locator("#cards")).toHaveText("Paint");
  });
});

async function declarationHash(pages: PageDataFixture, artifactId: string): Promise<string> {
  const response = await pages.client.api(
    pages.client.administrator,
    "GET",
    `/api/v1/artifacts/${artifactId}/runtime`,
  );
  return runtimeSchema.parse(await response.json()).declarationHash;
}
