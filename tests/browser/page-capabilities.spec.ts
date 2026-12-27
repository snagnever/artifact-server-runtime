import {expect, test} from "@playwright/test";

import {
  startBrowserFixture,
  stopBrowserFixture,
  type BrowserFixture,
} from "./browser-fixture.js";
import {htmlPage, PageDataFixture} from "./page-data-fixture.js";

const pageScript = '<script src="/.artifactserver/runtime.js"></script>';

/** A page that calls the runtime and shows each result as text. */
const callingPage = (calls: string) => htmlPage("index.html", `
  <head><title>Capabilities</title>${pageScript}</head>
  <h1>Capabilities</h1>
  <script>
    const show = (id, value) => {
      const line = document.createElement("p");
      line.id = id;
      line.textContent = typeof value === "string" ? value : JSON.stringify(value);
      document.body.append(line);
    };
    const run = (id, call) => call().then(
      (value) => show(id, value), (error) => show(id, "Error: " + error.code));
    const {capabilities, data, profile} = window.artifactServer;
    ${calls}
  </script>`);

test.describe("Page capabilities in Review", () => {
  let fixture: BrowserFixture;
  let pages: PageDataFixture;

  test.beforeEach(async ({browser}) => {
    fixture = await startBrowserFixture(browser);
    pages = await PageDataFixture.start(fixture);
  });

  test.afterEach(async () => {
    await stopBrowserFixture(fixture);
  });

  test("RTM-013-B: a version 1 declaration keeps its answer without a new question, and the request for a version 2 declaration describes each capability", async () => {
    const {page} = fixture;
    await pages.signIn("Ada Voter", "ada@example.test");
    const request = page.getByRole("region", {name: "Data request"});
    const allow = request.getByRole("button", {exact: true, name: "Allow"});
    const version1 = {data: {collections: {votes: {read: "member", write: "author"}}}, version: 1};
    const published = await pages.publish([callingPage(`
      run("names", capabilities);
      run("who", data.whoami);`)], version1);
    let preview = await pages.open(published);
    await expect(preview.locator("#names")).toHaveText("[]");
    await expect(request).toContainText("This page wants to use stored data");
    await request.getByRole("button", {name: "See details"}).click();
    await expect(request).toContainText("not your name or email address");
    await allow.click();
    await expect(preview.locator("#who")).toContainText("vis_");
    // The same version 1 declaration has the same hash, so nobody answers again.
    await pages.declare(published, version1);
    await page.reload();
    preview = await pages.open(published);
    await expect(preview.locator("#who")).toContainText("vis_");
    await expect(request).toHaveCount(0);

    await pages.declare(published, {capabilities: {profile: {email: true}}, version: 2});
    preview = await pages.open(published);
    await expect(preview.locator("#names")).toHaveText('["profile"]');
    await expect(request).toContainText("This page asks for your permission");
    await request.getByRole("button", {name: "See details"}).click();
    await expect(request).toContainText("Your name and role");
    await expect(request.getByLabel("Also give the page my email address")).not.toBeChecked();
    await expect(request).not.toContainText("not your name or email address");
    await allow.click();
    await expect(request).toHaveCount(0);
  });

  test("RTM-013-F: an unavailable capability is refused in the declaration, and a call of an undeclared capability is refused without a question", async () => {
    const {page} = fixture;
    await pages.signIn("Ada Voter", "ada@example.test");
    const published = await pages.publish([callingPage(`
      run("names", capabilities);
      run("me", profile.me);
      run("find", () => profile.find("Ada"));`)]);
    const refused = await pages.client.api(
      pages.client.administrator,
      "PUT",
      `/api/v1/artifacts/${published.artifact.id}/runtime`,
      {
        declaration: {capabilities: {teleport: {}}, version: 2},
        expectedCurrentVersionId: published.version.id,
      },
    );
    expect(refused.status).toBe(400);

    const preview = await pages.open(published);
    await expect(preview.locator("#names")).toHaveText("[]");
    await expect(preview.locator("#me")).toHaveText("Error: not_declared");
    await expect(preview.locator("#find")).toHaveText("Error: not_declared");
    await expect(page.getByRole("region", {name: "Data request"})).toHaveCount(0);
  });

  test("RTM-014-B: a page shows the names of two people after both accepted, and an email address only after its own answer", async () => {
    const {page} = fixture;
    const published = await pages.publish([callingPage(`
      (async () => {
        const me = await profile.me();
        await data.shared("guests").set(me.visitorId, {arrived: true});
        const {documents} = await data.shared("guests").list();
        const people = await profile.get(documents.map(({author}) => author));
        show("me", me);
        show("guests", people.map(({name}) => name).join(", "));
      })().catch(({code}) => show("error", code));`)], {
      capabilities: {profile: {email: true}},
      data: {collections: {guests: {read: "member", write: "author"}}},
      version: 2,
    });
    const request = page.getByRole("region", {name: "Data request"});
    const allow = request.getByRole("button", {exact: true, name: "Allow"});

    await pages.signIn("Ada Voter", "ada@example.test");
    let preview = await pages.open(published);
    await allow.click();
    await expect(preview.locator("#guests")).toHaveText("Ada Voter");
    await expect(preview.locator("#me")).toContainText('"role":"member"');
    await expect(preview.locator("#me")).not.toContainText("email");

    await pages.signIn("Ben Guest", "ben@example.test");
    preview = await pages.open(published);
    await request.getByLabel("Also give the page my email address").check();
    await allow.click();
    await expect(preview.locator("#guests")).toHaveText("Ada Voter, Ben Guest");
    await expect(preview.locator("#me")).toContainText('"email":"ben@example.test"');

    // The person can take the email address back in Details.
    const openInspector = page.getByRole("button", {name: "Open inspector"});
    if (await openInspector.isVisible()) await openInspector.click();
    await page.getByRole("tab", {name: "Details"}).click();
    await page.getByRole("button", {name: "See and change"}).click();
    const share = page.getByLabel("Give the page my email address");
    await expect(share).toBeChecked();
    await share.click();
    await expect(share).not.toBeChecked();
    preview = await pages.open(published);
    await expect(preview.locator("#me")).toContainText("Ben Guest");
    await expect(preview.locator("#me")).not.toContainText("email");
  });

  test("RTM-014-F: a page gets no name without consent, a search never returns a person who did not accept, and no call returns the email address or the account ID of another person", async () => {
    const {page} = fixture;
    const published = await pages.publish([callingPage(`
      run("me", profile.me);
      run("find", () => profile.find("voter"));
      run("short", () => profile.find("v"));`)], {
      capabilities: {profile: {email: true}},
      version: 2,
    });
    const request = page.getByRole("region", {name: "Data request"});
    const ada = await pages.signIn("Ada Voter", "ada@example.test");
    let preview = await pages.open(published);
    await request.getByRole("button", {name: "Don’t allow"}).click();
    await expect(preview.locator("#me")).toHaveText("Error: consent_required");
    await expect(preview.locator("#find")).toHaveText("Error: consent_required");

    await pages.signIn("Ben Voter", "ben@example.test");
    preview = await pages.open(published);
    await request.getByRole("button", {exact: true, name: "Allow"}).click();
    await expect(preview.locator("#find")).toHaveText(
      /^\[\{"name":"Ben Voter","visitorId":"vis_[^"]+"\}\]$/u,
    );
    await expect(preview.locator("#short")).toHaveText("Error: invalid_request");
    const seen = await preview.locator("body").textContent() ?? "";
    expect([ada.name, ada.email, ada.actor.id].filter((secret) => seen.includes(secret)))
      .toEqual([]);
  });
});
