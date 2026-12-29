import {expect, test} from "@playwright/test";

import {
  type BrowserFixture,
  libraryOf,
  openInFrame,
  startBrowserFixture,
  stopBrowserFixture,
} from "./browser-fixture.js";
import {publishFiles} from "./review-files-fixture.js";

const page = (name: string, icon: string) => ({
  bytes: new TextEncoder().encode(`<!doctype html><html lang="en"><head><title>${name}</title><meta name="artifact-icon" content="${icon}"></head><body><h1>${name}</h1></body></html>`),
  mediaType: "text/html",
  path: "index.html",
});

test.describe("The icon of a page", () => {
  let fixture: BrowserFixture;

  test.beforeEach(async ({browser}) => {
    fixture = await startBrowserFixture(browser);
    await publishFiles(fixture, [page("Office costs", "receipt")], {mode: "interact", name: "Office costs"});
    await publishFiles(fixture, [page("Moon trip", "spaceship")], {mode: "interact", name: "Moon trip"});
    await fixture.page.goto(`${fixture.server.baseUrl}/review?project=prj_default`);
  });

  test.afterEach(async () => {
    await stopBrowserFixture(fixture);
  });

  test("RTM-039-B: the library and the list show the icon that the page declares", async () => {
    const row = libraryOf(fixture.page).getByRole("button", {name: /^Office costs/u});
    await expect(row.locator(".as-picture svg.lucide-receipt")).toBeVisible();
    await openInFrame(fixture.page, "Office costs");
    const list = fixture.page.getByRole("complementary", {name: "Artifact catalog"});
    await expect(list.getByRole("button", {name: /^Office costs/u}).locator("svg.lucide-receipt")).toBeVisible();
  });

  test("RTM-039-F: an artifact with an unknown icon shows the first letter of its name", async () => {
    const picture = libraryOf(fixture.page).getByRole("button", {name: /^Moon trip/u}).locator(".as-picture");
    await expect(picture).toHaveText("M");
    await expect(picture.locator("svg")).toHaveCount(0);
  });
});
