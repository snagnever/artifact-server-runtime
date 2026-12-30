import {expect, test} from "@playwright/test";

import {
  openAdvanced,
  startBrowserFixture,
  stopBrowserFixture,
  type BrowserFixture,
} from "./browser-fixture.js";
import {htmlPage, PageDataFixture} from "./page-data-fixture.js";

const declaration = {
  capabilities: {
    device: {use: ["camera", "speech"]},
    files: {read: "public", write: "author"},
    profile: {email: true},
    publish: {},
  },
  data: {
    collections: {
      answers: {read: "manager", write: "author"},
      votes: {read: "public", write: "author"},
    },
    personal: true,
  },
  version: 2,
};

/** A page asks its question at the first call. */
const form = htmlPage("index.html", `
  <head><script src="/.artifactserver/runtime.js"></script></head>
  <h1>Form</h1>
  <script>window.artifactServer.profile.me().catch(() => undefined);</script>`);

/** What the short question says for the declaration, in its order. */
const brief = [
  "Use your name and role, and show your name to other people who allowed this page.",
  "Ask you to take a photo with the camera. The page gets only the photos you accept.",
  "Ask for text from your speech. Your browser can send the audio to a service of its vendor.",
  "Store files that you give to it. Everyone who can open the artifact can open them.",
  "Change this artifact in your name. You read and accept each change.",
  "Read and change shared data in your name. Everyone who can open the artifact can read some of it.",
  "Keep data that only you can read.",
];

test.describe("ADM-010: words for a person who is not technical", () => {
  let fixture: BrowserFixture;
  let pages: PageDataFixture;

  test.beforeEach(async ({browser}) => {
    fixture = await startBrowserFixture(browser);
    pages = await PageDataFixture.start(fixture);
  });
  test.afterEach(async () => stopBrowserFixture(fixture));

  test("ADM-010-B: the question of a page has one line for each permission, its details name the rules, and Details shows the answer", async () => {
    const {page} = fixture;
    await pages.signIn("Ana Guest", "ana@example.test");
    const published = await pages.publish([form], declaration);
    await pages.open(published);
    const request = page.getByRole("region", {name: "Data request"});
    await expect(request.getByRole("listitem")).toHaveText(brief);
    // Each line has its own icon. The icon adds no words for a screen reader.
    const icons = request.getByRole("listitem").locator("svg[aria-hidden=true]");
    await expect(icons).toHaveCount(brief.length);
    expect(new Set(await icons.evaluateAll((all) => all.map(({innerHTML}) => innerHTML))).size)
      .toBe(brief.length);
    await expect(request.getByLabel("Also give the page my email address")).not.toBeChecked();

    await request.getByRole("button", {name: "See details"}).click();
    await expect(request.getByRole("listitem").filter({hasText: "votes"}))
      .toContainText("Everyone who can open the artifact can read it. Signed-in people can add to it, and change only what they added.");
    await expect(request.getByRole("listitem").filter({hasText: "answers"}))
      .toContainText("Only the owner and administrators can read it.");
    await request.getByRole("button", {name: "Hide details"}).click();
    await expect(request.getByRole("listitem")).toHaveText(brief);
    await request.getByRole("button", {exact: true, name: "Allow"}).click();
    await expect(request).toHaveCount(0);

    await page.getByRole("tab", {name: "Details"}).click();
    const details = page.getByRole("tabpanel", {name: "Details"});
    await expect(details.getByRole("heading", {name: "Page permission"})).toBeVisible();
    await expect(details.getByText("You allowed what this page asks for.")).toBeVisible();
    await expect(details.getByRole("button", {name: "Don’t allow"})).toHaveCount(0);
    await details.getByRole("button", {name: "See and change"}).click();
    await expect(details.getByText("Your personal area")).toBeVisible();
    await expect(details.getByLabel("Give the page my email address")).not.toBeChecked();
    await details.getByRole("button", {name: "Don’t allow"}).click();
    await expect(details.getByText("You did not allow what this page asks for.")).toBeVisible();
  });

  test("ADM-010-F: a page of an agent has a name and not an ID, and an empty Sent list is not a choice", async () => {
    const {page} = fixture;
    await pages.signIn("Ana Guest", "ana@example.test");
    const published = await pages.publish([htmlPage("index.html", "<h1>Report</h1>")]);
    await pages.open(published);
    await page.getByRole("tab", {name: "Comments"}).click();
    await expect(page.getByRole("combobox", {name: "Comment filter"}).locator("option"))
      .toHaveText(["Open (0)", "All (0)", "Resolved (0)"]);
    await page.getByRole("tab", {name: "Details"}).click();
    const history = page.getByRole("tabpanel", {name: "Details"});
    await openAdvanced(history);
    const action = history.locator("summary").filter({hasText: "Published version"});
    await expect(action).toContainText("AI agent of this server");
    await expect(action).not.toContainText("local-api-token");
  });
});
