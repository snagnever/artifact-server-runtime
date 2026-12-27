import {expect, type Page, test} from "@playwright/test";

import type {PublishResponse} from "../support/publishing.js";
import {
  type BrowserFixture,
  localLogin,
  startBrowserFixture,
  stopBrowserFixture,
} from "./browser-fixture.js";
import {createThreadOverApi} from "./comment-api.js";
import {htmlPage, previewOf} from "./page-data-fixture.js";
import {publishFiles} from "./review-files-fixture.js";

/** Review asks for a new version each 7 seconds. */
const nextPoll = {timeout: 20_000};

const form = (number: number, extra = "") => htmlPage("index.html", `
  <title>Order</title><h1>Order ${number}</h1>
  <label>City <input id="city" value="Rome"></label>
  <label>Size <select name="size"><option>S</option><option>M</option></select></label>
  <label><input type="checkbox" name="extra" value="ice"> Ice</label>
  <textarea aria-label="Notes"></textarea>
  <input id="untouched" value="start ${number}">
  <input id="secret" type="password">
  <button type="button" onclick="secret.type='text'">Show password</button>
  <output id="total"></output>
  ${extra}
  <script>
    city.addEventListener("input", () => { total.textContent = "To " + city.value; });
  </script>`);

function address({baseUrl}: {readonly baseUrl: string}, {artifact}: PublishResponse): string {
  return `${baseUrl}/review?project=${artifact.projectId}&artifact=${artifact.id}`;
}

function versionInAddress(page: Page): string | null {
  return new URL(page.url()).searchParams.get("version");
}

test.describe("A new version of an open page", () => {
  let fixture: BrowserFixture;

  test.beforeEach(async ({browser}) => {
    fixture = await startBrowserFixture(browser);
    await localLogin(fixture);
  });
  test.afterEach(async () => {
    await stopBrowserFixture(fixture);
  });

  test("RTM-028-B: a page in use changes to the new version and keeps what the person typed, and a reload shows the current version", async () => {
    const {page, server} = fixture;
    const first = await publishFiles(fixture, [form(1)], {mode: "interact"});
    // This address means the current version, so Review follows the next one.
    await page.goto(`${server.baseUrl}/artifacts/${first.artifact.id}`);
    const preview = previewOf(page);
    await expect(preview.locator("h1")).toHaveText("Order 1");
    expect(versionInAddress(page)).toBeNull();
    await preview.getByLabel("City").fill("Lima </script>");
    await preview.getByLabel("Size").press("m");
    await preview.getByLabel("Ice").check();
    await preview.getByLabel("Notes").fill("Two\nlines");
    await preview.locator("#secret").fill("hunter2");
    // A page can show the text of a password. The field stays secret.
    await preview.getByRole("button", {name: "Show password"}).click();

    const second = await publishFiles(fixture, [form(2)], {previous: first});
    await expect(preview.locator("h1")).toHaveText("Order 2", nextPoll);
    await expect(preview.getByLabel("City")).toHaveValue("Lima </script>");
    await expect(preview.locator("#total")).toHaveText("To Lima </script>");
    await expect(preview.getByLabel("Size")).toHaveValue("M");
    await expect(preview.getByLabel("Ice")).toBeChecked();
    await expect(preview.getByLabel("Notes")).toHaveValue("Two\nlines");
    await expect(preview.locator("#untouched")).toHaveValue("start 2");
    await expect(preview.locator("#secret")).toHaveValue("");
    await expect(page.getByRole("status", {name: "Another version is current"})).toHaveCount(0);
    expect(versionInAddress(page)).toBeNull();

    // The values stay through a second change also when a script makes the field.
    const late = "<script>setTimeout(() => document.body.insertAdjacentHTML('beforeend', '<input id=city>'), 800)</script>";
    await publishFiles(fixture, [htmlPage("index.html", `<title>Order</title><h1>Order 3</h1>${late}`)], {previous: second});
    await expect(preview.locator("h1")).toHaveText("Order 3", nextPoll);
    await expect(preview.locator("#city")).toHaveValue("Lima </script>");

    await page.reload();
    await expect(preview.locator("h1")).toHaveText("Order 3");
    await expect(preview.locator("#city")).toHaveValue("");
  });

  test("RTM-028-F: a version with comments and a version of an exact link stay open with a notice, and a failed read keeps the page", async () => {
    const {page, server} = fixture;
    const notice = page.getByRole("status", {name: "Another version is current"});
    const preview = previewOf(page);
    const commented = await publishFiles(fixture, [form(1)], {mode: "annotate"});
    await createThreadOverApi(fixture, {
      artifactId: commented.artifact.id,
      body: "Change the title",
      idempotencyKey: "new-version-comment",
      versionId: commented.version.id,
    });
    await page.goto(address(server, commented));
    await expect(page.getByText("Change the title")).toBeVisible();
    await publishFiles(fixture, [form(2)], {previous: commented});
    await expect(notice).toContainText("There is a new version: version 2. You see version 1 and its comments.", nextPoll);
    await expect(preview.locator("h1")).toHaveText("Order 1");
    await expect(page.getByText("Change the title")).toBeVisible();
    // The address now names the version, so a reload does not leave the comments.
    expect(versionInAddress(page)).toBe(commented.version.id);
    await page.reload();
    await expect(notice).toBeVisible();
    await expect(preview.locator("h1")).toHaveText("Order 1");
    await notice.getByRole("button", {name: "Open version 2"}).click();
    await expect(preview.locator("h1")).toHaveText("Order 2");
    await expect(notice).toHaveCount(0);
    expect(versionInAddress(page)).toBeNull();

    const exact = await publishFiles(fixture, [form(1)], {mode: "interact", name: "Exact"});
    await page.goto(`${address(server, exact)}&version=${exact.version.id}`);
    await expect(preview.locator("h1")).toHaveText("Order 1");
    await preview.getByLabel("City").fill("Oslo");
    // The first read of the new version fails. The page stays, and Review tries again.
    await page.route(`**/api/v1/artifacts/${exact.artifact.id}/versions?*`, (route) =>
      route.fulfill({status: 503}), {times: 1});
    await publishFiles(fixture, [form(2)], {previous: exact});
    await expect(notice).toBeVisible({timeout: 30_000});
    await expect(preview.getByLabel("City")).toHaveValue("Oslo");
    expect(versionInAddress(page)).toBe(exact.version.id);
    await notice.getByRole("button", {name: "Stay here"}).click();
    await expect(notice).toHaveCount(0);
    await expect(preview.locator("h1")).toHaveText("Order 1");
  });
});
