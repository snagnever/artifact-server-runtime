import {expect, test} from "@playwright/test";
import {z} from "zod";

import type {PublishResponse} from "../support/publishing.js";
import {
  startBrowserFixture,
  stopBrowserFixture,
  type BrowserFixture,
} from "./browser-fixture.js";
import {htmlPage, PageDataFixture, previewOf} from "./page-data-fixture.js";

/** A page with one button for each call. The result shows below the buttons. */
const reportPage = htmlPage("index.html", `
  <head><title>Report</title><script src="/.artifactserver/runtime.js"></script></head>
  <h1>Report</h1>
  <section><p>First result</p><p>Total: 42</p></section>
  <hr>
  <p id="result"></p>
  <script>
    const {comments} = window.artifactServer;
    const total = document.querySelectorAll("section p")[1];
    const calls = {
      "Propose": () => comments.propose({body: "The total looks wrong.", element: total}),
      "Propose for the version": () => comments.propose({body: "Good report."}),
      "Propose nothing": () => comments.propose({body: " "}),
      "Propose at a line": () => comments.propose({body: "x", element: document.querySelector("hr")}),
      "Propose for another": () =>
        comments.propose({artifactId: "art_other", author: "someone", body: "Hello"}),
      "Two": () => Promise.allSettled([1, 2].map(() => comments.propose({body: "x"})))
        .then((all) => all.map(({reason}) => reason?.code ?? "stored")),
      "Open": () => comments.open(),
      "Open at total": () => comments.open({element: total}),
    };
    let count = 0;
    for (const [name, call] of Object.entries(calls)) {
      const button = document.createElement("button");
      button.textContent = name;
      button.type = "button";
      button.addEventListener("click", async () => {
        const answer = await call().catch(({code}) => "Error: " + code);
        count += 1;
        document.getElementById("result").textContent = count + " " + JSON.stringify(answer);
      });
      document.body.append(button);
    }
    document.body.dataset.calls = Object.keys(comments).join();
  </script>`);

const declaration = {capabilities: {comments: {}}, version: 2};
const threadsSchema = z.object({
  items: z.array(z.object({
    anchor: z.unknown(),
    author: z.object({displayName: z.string()}).loose(),
    body: z.string(),
    path: z.string().nullable(),
  }).loose()),
}).loose();

test.describe("Comments of a page", () => {
  let fixture: BrowserFixture;
  let pages: PageDataFixture;

  test.beforeEach(async ({browser}) => {
    fixture = await startBrowserFixture(browser);
    pages = await PageDataFixture.start(fixture);
    await pages.signIn("Ana", "ana@example.test");
  });

  test.afterEach(() => stopBrowserFixture(fixture));

  const stored = async (published: PublishResponse) => {
    const response = await pages.client.api(
      pages.client.administrator,
      "GET",
      `/api/v1/artifacts/${published.artifact.id}/comments`,
    );
    return threadsSchema.parse(await response.json()).items
      .map(({anchor, author, body, path}) => ({anchor, author: author.displayName, body, path}));
  };

  test("RTM-018-B: a comment that the person changes and accepts appears at the marked element with the person as author and a record of the proposal", async () => {
    const {page} = fixture;
    const published = await pages.publish([reportPage], declaration);
    const preview = await pages.open(published);
    const click = (name: string) => preview.getByRole("button", {exact: true, name}).click();
    const confirmation = page.getByRole("region", {name: "Confirmation"});
    const field = confirmation.getByLabel("Comment");

    await click("Propose");
    const request = page.getByRole("region", {name: "Data request"});
    await request.getByRole("button", {name: "See details"}).click();
    await expect(request).toContainText("The page can propose a comment.");
    await request.getByRole("button", {exact: true, name: "Allow"}).click();
    await expect(confirmation).toContainText("On this part of the page");
    await expect(confirmation).toContainText("Total: 42");
    await expect(field).toHaveValue("The total looks wrong.");
    expect(await stored(published)).toEqual([]);
    await field.fill("The total should be 41.");
    await confirmation.getByRole("button", {name: "Post comment"}).click();
    await expect(preview.locator("#result")).toHaveText('1 {"stored":true}');
    await click("Propose for the version");
    await expect(confirmation).toContainText("On the whole version");
    await confirmation.getByRole("button", {name: "Post comment"}).click();
    await expect(preview.locator("#result")).toHaveText('2 {"stored":true}');

    const total = {
      htmlAnchor: {selector: expect.any(String), tagName: "p", text: "Total: 42"},
      originalText: "Total: 42",
      proposedBy: "page",
    };
    expect(await stored(published)).toEqual(expect.arrayContaining([
      {anchor: total, author: "Ana", body: "The total should be 41.", path: "index.html"},
      {
        anchor: {htmlAnchor: null, originalText: "", proposedBy: "page"},
        author: "Ana",
        body: "Good report.",
        path: null,
      },
    ]));

    await page.reload();
    await page.getByRole("tab", {name: /Comments/u}).click();
    const card = page.getByRole("article").filter({hasText: "The total should be 41."});
    await expect(card).toContainText("Proposed by the page");
    await expect(card).not.toContainText("Location unavailable");
    await card.getByRole("button", {name: /Total: 42/u}).click();
    await expect(previewOf(page).getByRole("button", {name: /comment|annotation/iu}).first())
      .toBeVisible();

    // The person writes this comment, so no page proposed it.
    await click("Open at total");
    const composer = page.getByLabel("Comment on selection");
    await expect(composer).toBeFocused();
    await composer.fill("My own words.");
    await page.getByRole("button", {name: "Post comment"}).click();
    await expect.poll(async () => (await stored(published)).length).toBe(3);
    expect(await stored(published)).toContainEqual({
      anchor: {htmlAnchor: total.htmlAnchor, originalText: "Total: 42"},
      author: "Ana",
      body: "My own words.",
      path: "index.html",
    });
    await click("Open");
    await expect(page.getByLabel("Add a comment")).toBeFocused();
  });

  test("RTM-018-F: a refused proposal stores nothing, a page has no call to read or change a comment, and it cannot name another author or artifact", async () => {
    const {page} = fixture;
    const published = await pages.publish([reportPage], declaration);
    const preview = await pages.open(published);
    const result = preview.locator("#result");
    const click = (name: string) => preview.getByRole("button", {exact: true, name}).click();
    const confirmation = page.getByRole("region", {name: "Confirmation"});
    const refuse = () => confirmation.getByRole("button", {name: "Don’t post"}).click();
    await expect(preview.locator("body")).toHaveAttribute("data-calls", "open,propose");

    await click("Propose");
    await page.getByRole("region", {name: "Data request"})
      .getByRole("button", {exact: true, name: "Allow"}).click();
    await refuse();
    await expect(result).toHaveText('1 "Error: declined"');
    await click("Propose nothing");
    await expect(result).toHaveText('2 "Error: invalid_request"');
    await click("Propose at a line");
    await expect(result).toHaveText('3 "Error: invalid_request"');
    expect(await stored(published)).toEqual([]);

    // The page names another author and artifact. Review does not read them.
    await click("Propose for another");
    await confirmation.getByRole("button", {name: "Post comment"}).click();
    await expect(result).toHaveText('4 {"stored":true}');
    expect(await stored(published)).toMatchObject([{author: "Ana", body: "Hello"}]);

    await click("Two");
    await refuse();
    await expect(result).toHaveText('5 ["declined","conflict"]');
    await click("Propose");
    await refuse();
    await click("Propose");
    await refuse();
    await expect(result).toHaveText('7 "Error: declined"');
    await click("Propose");
    await expect(result).toHaveText('8 "Error: declined"');
    await expect(confirmation).toHaveCount(0);

    await pages.declare(published, {capabilities: {downloads: {}}, version: 2});
    await click("Propose");
    await expect(result).toHaveText('9 "Error: not_declared"');
    await click("Open");
    await expect(result).toHaveText('10 "Error: not_declared"');
    expect(await stored(published)).toHaveLength(1);
  });
});
