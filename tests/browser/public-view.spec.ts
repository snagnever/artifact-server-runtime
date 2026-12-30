import {expect, type FrameLocator, type Page, test} from "@playwright/test";

import type {PublishResponse} from "../support/publishing.js";
import {currentReviewLink} from "../support/publishing.js";
import {
  type BrowserFixture,
  startBrowserFixture,
  stopBrowserFixture,
} from "./browser-fixture.js";
import {htmlPage, PageDataFixture, previewOf} from "./page-data-fixture.js";

const declaration = {
  data: {
    collections: {
      news: {read: "public", write: "manager"},
      notes: {read: "manager", write: "manager"},
      votes: {read: "member", write: "member"},
    },
    personal: true,
  },
  version: 1,
};

const newsScript = `
  <ul id="news"></ul>
  <script src="/.artifactserver/runtime.js"></script>
  <script>
    window.artifactServer.data.shared("news").list().then(
      ({documents}) => {
        document.getElementById("news").innerHTML = documents
          .map(({value}) => "<li>" + value.title + "</li>").join("");
      },
      ({code}) => { document.getElementById("news").textContent = "Error: " + code; },
    );
  </script>`;

/** Try each operation and show its result code. */
const attemptsPage = htmlPage("index.html", `
  <head><title>Attempts</title></head>
  <button id="again">Read again</button><pre id="result"></pre>
  <script src="/.artifactserver/runtime.js"></script>
  <script>
    const {personal, shared, whoami} = window.artifactServer.data;
    const codeOf = (request) => request.then((value) => value, ({code}) => code);
    const show = (result) => {
      document.getElementById("result").textContent = JSON.stringify(result);
    };
    document.getElementById("again").addEventListener("click", async () => {
      show(await codeOf(shared("news").get("first")));
    });
    Promise.all([
      shared("news").set("first", {title: "Changed"}),
      shared("news").merge("first", {title: "Changed"}),
      shared("news").delete("first"),
      shared("votes").set("mine", {choice: "a"}),
      shared("votes").list(),
      shared("notes").get("first"),
      shared("absent").list(),
      personal("drafts").list(),
      personal("drafts").set("mine", {text: "a"}),
      shared("news").get("absent"),
      whoami(),
    ].map(codeOf)).then(show);
  </script>`);

/** The document of the page that the viewer shows. */
function shownPage(page: Page): FrameLocator {
  return page.frameLocator("body > iframe");
}

test.describe("The public viewer", () => {
  let fixture: BrowserFixture;
  let pages: PageDataFixture;

  test.beforeEach(async ({browser}) => {
    fixture = await startBrowserFixture(browser);
    pages = await PageDataFixture.start(fixture);
  });

  test.afterEach(() => stopBrowserFixture(fixture));

  const write = async (
    {artifact}: PublishResponse,
    collection: string,
    title: string,
  ): Promise<void> => {
    const response = await fetch(
      `${fixture.server.baseUrl}/api/v1/artifacts/${artifact.id}/data/shared/${collection}/first`,
      {
        body: JSON.stringify({expectedRevision: 0, value: {title}}),
        headers: {
          Authorization: `Bearer ${fixture.installation.apiToken}`,
          "Content-Type": "application/json",
        },
        method: "PUT",
      },
    );
    expect(response.status).toBe(200);
  };

  test("RTM-007-B: a person without an account opens the public link, and each page of the version shows the public documents", async () => {
    const {context, page} = fixture;
    const published = await pages.publish([
      htmlPage("index.html", `<h1>News</h1><a href="more.html">More</a>${newsScript}`),
      htmlPage("more.html", `<h1>More news</h1>${newsScript}`),
    ], declaration, "public_link");
    await write(published, "news", "The office moves");
    expect(await context.cookies()).toEqual([]);

    await page.goto(published.links.artifact);
    await expect(page).toHaveURL(new RegExp(`/view/${published.artifact.id}$`, "u"));
    await expect(page).toHaveTitle("Field guide");
    await expect(shownPage(page).locator("#news li")).toHaveText(["The office moves"]);
    await shownPage(page).getByRole("link", {name: "More"}).click();
    await expect(shownPage(page).locator("h1")).toHaveText("More news");
    await expect(shownPage(page).locator("#news li")).toHaveText(["The office moves"]);
    expect(await context.cookies()).toEqual([]);
  });

  test("RTM-007-F: a person without an account cannot write or read other documents, and loses the viewer when an administrator makes the link private", async () => {
    const {page} = fixture;
    const published = await pages.publish([attemptsPage], declaration, "public_link");
    await Promise.all(["news", "notes", "votes"].map((collection) =>
      write(published, collection, "Original")
    ));
    await page.goto(published.links.artifact);
    const result = shownPage(page).locator("#result");
    await expect(result).toHaveText(JSON.stringify([
      "access_denied",
      "access_denied",
      "access_denied",
      "access_denied",
      "access_denied",
      "access_denied",
      "not_declared",
      "access_denied",
      "access_denied",
      "not_found",
      {manager: false, visitorId: null},
    ]));
    const original = [expect.objectContaining({id: "first", value: {title: "Original"}})];
    expect(await Promise.all(["news", "notes", "votes"].map((collection) =>
      pages.documents(published, collection)
    ))).toEqual([original, original, original]);
    const again = shownPage(page).getByRole("button", {name: "Read again"});
    await again.click();
    await expect(result).toContainText('"title":"Original"');

    const madePrivate = await pages.client.api(
      pages.client.administrator,
      "POST",
      "/api/v1/administration/public-links/make-private",
      {
        items: [{
          artifactId: published.artifact.id,
          expectedCurrentVersionId: published.version.id,
          idempotencyKey: crypto.randomUUID(),
          projectId: published.artifact.projectId,
        }],
      },
    );
    expect(madePrivate.status).toBe(200);
    await again.click();
    await expect(result).toHaveText('"unavailable"');
    const reloaded = await page.reload();
    expect(reloaded?.status()).toBe(404);
    await expect(page.locator("iframe")).toHaveCount(0);
  });

  test("RTM-007: the viewer shows a document that a person changed in Review", async ({browser}) => {
    const {page} = fixture;
    await pages.signIn("Ada Lovelace", "ada@example.test");
    const published = await pages.publish([htmlPage("index.html", `
      <button id="save" type="button">Save</button>
      ${newsScript}
      <script>
        document.getElementById("save").addEventListener("click", async () => {
          await window.artifactServer.data.shared("news").set("first", {title: "Open"});
          document.getElementById("save").textContent = "Saved";
        });
      </script>`)], {
      data: {collections: {news: {read: "public", write: "member"}}},
      version: 1,
    }, "public_link");
    const preview = await pages.open(published);
    await page.getByRole("button", {exact: true, name: "Allow"}).click();
    await preview.getByRole("button", {name: "Save"}).click();
    await expect(preview.getByRole("button", {name: "Saved"})).toBeVisible();

    const visitor = await browser.newPage();
    await visitor.goto(published.links.artifact);
    await expect(shownPage(visitor).locator("#news li")).toHaveText(["Open"]);
    await visitor.close();
  });

  test("RTM-007: a signed-in person has no identity in the viewer, and the page cannot navigate it", async () => {
    const {page} = fixture;
    await pages.signIn("Ada Lovelace", "ada@example.test");
    const published = await pages.publish([htmlPage("index.html", `
      <pre id="viewer"></pre>
      <script src="/.artifactserver/runtime.js"></script>
      <script>
        window.artifactServer.data.whoami().then((viewer) => {
          let navigation = "allowed";
          try { window.top.location.href = "about:blank"; } catch { navigation = "refused"; }
          document.getElementById("viewer").textContent = JSON.stringify({navigation, viewer});
        });
      </script>`)], declaration, "public_link");
    const sent: string[] = [];
    page.on("request", (request) => {
      if (request.url().includes("/api/v1/")) sent.push(JSON.stringify(request.headers()));
    });
    await page.goto(`${fixture.server.baseUrl}/view/${published.artifact.id}`);
    await expect(shownPage(page).locator("#viewer")).toHaveText(JSON.stringify({
      navigation: "refused",
      viewer: {manager: false, visitorId: null},
    }));
    expect(sent).toHaveLength(1);
    expect(sent.filter((headers) => /cookie|csrf|authorization/iu.test(headers))).toEqual([]);
  });

  test("RTM-007: the link of a page with data for members opens Review for a signed-in person, and shows the way to Review to each other person", async ({browser}) => {
    const {page} = fixture;
    const published = await pages.publish([htmlPage("index.html", newsScript)], {
      data: {collections: {news: {read: "member", write: "member"}}},
      version: 1,
    }, "public_link");
    await write(published, "news", "The office moves");
    const review = page.getByRole("link", {name: "Open in Artifact Lib"});

    await page.goto(published.links.artifact);
    await expect(page).toHaveURL(new RegExp(`/view/${published.artifact.id}$`, "u"));
    await expect(shownPage(page).locator("#news")).toHaveText("Error: access_denied");
    await expect(review).toHaveAttribute("href", currentReviewLink(published));
    const notice = page.locator(".review-notice");
    await expect(notice).toHaveText(
      "You are on the computer of this server. Open in Artifact Lib as the owner.",
    );
    // A person on another computer gets no session from a local server.
    await page.setExtraHTTPHeaders({"X-Forwarded-For": "203.0.113.9"});
    await page.reload();
    await expect(notice).toHaveText("Some data of this page needs a sign-in. Open in Artifact Lib");
    await page.setExtraHTTPHeaders({});
    await page.reload();

    await pages.signIn("Ada Lovelace", "ada@example.test");
    await review.click();
    await page.getByRole("button", {exact: true, name: "Allow"}).click();
    await expect(previewOf(page).locator("#news li")).toHaveText(["The office moves"]);
    await page.goto(published.links.artifact);
    await expect(previewOf(page).locator("#news li")).toHaveText(["The office moves"]);
    await page.goto(`${fixture.server.baseUrl}/review/${published.artifact.id}`);
    await expect(previewOf(page).locator("#news li")).toHaveText(["The office moves"]);

    const visitor = await browser.newContext();
    await visitor.addCookies([
      {name: "artifact_session", url: fixture.server.baseUrl, value: "a".repeat(43)},
    ]);
    const expired = await visitor.newPage();
    await expired.goto(published.links.artifact);
    await expect(expired).toHaveURL(new RegExp(`/view/${published.artifact.id}$`, "u"));
    await visitor.close();
  });

  test("RTM-007: a public page without data for members shows no way to Review", async () => {
    const {page} = fixture;
    const published = await pages.publish([htmlPage("index.html", newsScript)], {
      data: {collections: {news: {read: "public", write: "manager"}}},
      version: 1,
    }, "public_link");
    await write(published, "news", "The office moves");
    await page.goto(published.links.artifact);
    await expect(shownPage(page).locator("#news li")).toHaveText(["The office moves"]);
    await expect(page.getByRole("link", {name: "Open in Artifact Lib"})).toHaveCount(0);
  });

  test("RTM-007: a page of another origin in the viewer gets no connection", async () => {
    const {page} = fixture;
    const other = await pages.publish([htmlPage("index.html", newsScript)], null, "public_link");
    const published = await pages.publish([htmlPage("index.html", `
      <h1>First</h1><iframe id="nested" src="${other.links.version}"></iframe>${newsScript}`)],
    declaration, "public_link");
    await write(published, "news", "The office moves");
    await page.goto(published.links.artifact);
    await expect(shownPage(page).locator("#news li")).toHaveText(["The office moves"]);
    await expect(shownPage(page).frameLocator("#nested").locator("#news"))
      .toHaveText("Error: unavailable", {timeout: 10_000});

    // The same page at its own address has no viewer, so it has no connection.
    await page.goto(published.links.version);
    await expect(page.locator("#news")).toHaveText("Error: unavailable");
  });
});
