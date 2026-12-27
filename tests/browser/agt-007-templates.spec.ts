import {expect, test} from "@playwright/test";
import {z} from "zod";

import {currentReviewLink} from "../support/publishing.js";
import {
  type BrowserFixture,
  startBrowserFixture,
  stopBrowserFixture,
} from "./browser-fixture.js";
import {htmlPage, PageDataFixture} from "./page-data-fixture.js";

const publishedSchema = z.object({
  artifact: z.object({id: z.string(), projectId: z.string()}).loose(),
  links: z.object({review: z.url()}).loose(),
}).loose();

/** Add one note with each click and show the number of notes. */
const notes = htmlPage("index.html", `
  <head><title>Notes</title><link rel="stylesheet" href="site.css"></head>
  <h1>Notes</h1><p id="count"></p><button id="add" type="button">Add</button>
  <script src="/.artifactserver/runtime.js"></script>
  <script>
    const notes = window.artifactServer.data.shared("notes");
    const show = async () => {
      const {documents} = await notes.list();
      document.getElementById("count").textContent = documents.length + " notes";
    };
    document.getElementById("add").addEventListener("click", async () => {
      await notes.set(crypto.randomUUID(), {text: "A note"});
      await show();
    });
    show();
  </script>`);
const style = {
  bytes: new TextEncoder().encode("h1 {color: rgb(0, 128, 128)}"),
  mediaType: "text/css",
  path: "site.css",
};

let fixture: BrowserFixture;

test.beforeEach(async ({browser}) => {
  fixture = await startBrowserFixture(browser);
});

test.afterEach(async () => stopBrowserFixture(fixture));

test("AGT-007: a page from a template works in Review and starts without the documents of the template", async () => {
  const pages = await PageDataFixture.start(fixture);
  const template = await pages.publish([notes, style], {
    data: {collections: {notes: {read: "member", write: "member"}}},
    version: 1,
  });
  const agent = {
    id: "administrator-key",
    memberId: null,
    token: fixture.installation.apiToken,
  };
  const mark = await pages.client.mcp(agent, "artifact_set_template", {
    artifactId: template.artifact.id,
    description: "A page for notes",
  });
  expect(mark.isError).toBe(false);
  const {page} = fixture;
  const source = await pages.open(template);
  await page.getByRole("button", {exact: true, name: "Allow"}).click();
  await expect(source.locator("#count")).toHaveText("0 notes");
  await source.getByRole("button", {name: "Add"}).click();
  await expect(source.locator("#count")).toHaveText("1 notes");

  const answer = await pages.client.mcp(agent, "artifact_create_from_template", {
    idempotencyKey: crypto.randomUUID(),
    name: "Notes of October",
    templateArtifactId: template.artifact.id,
  });
  const created = publishedSchema.parse(answer.structured);
  const url = new URL(currentReviewLink(created));
  url.searchParams.delete("view");
  await page.goto(url.href);
  const copy = page.frameLocator(".as-artifact-frame").frameLocator("iframe");
  // The declaration is the same, but the person answers for each artifact.
  await page.getByRole("button", {exact: true, name: "Allow"}).click();
  await expect(copy.locator("#count")).toHaveText("0 notes");
  await expect(copy.getByRole("heading", {name: "Notes"}))
    .toHaveCSS("color", "rgb(0, 128, 128)");
  await copy.getByRole("button", {name: "Add"}).click();
  await copy.getByRole("button", {name: "Add"}).click();
  await expect(copy.locator("#count")).toHaveText("2 notes");
  expect(await pages.documents(template, "notes")).toHaveLength(1);
});
