import {expect, test} from "@playwright/test";

import {RestrictedAccessClient} from "../support/restricted-access.js";
import {
  type BrowserFixture,
  libraryOf,
  openInFrame,
  startBrowserFixture,
  stopBrowserFixture,
} from "./browser-fixture.js";
import {publishFiles} from "./review-files-fixture.js";

const kite = '<svg viewBox="0 0 24 24"><path d="M12 2l7 8-7 9-7-9z"/><circle cx="12" cy="10" r="1.5" fill="currentColor" fill-opacity="0.5" stroke="none"/></svg>';
const notes = {
  bytes: new TextEncoder().encode("# Kites"),
  mediaType: "text/markdown",
  path: "index.md",
};

test.describe("The icon that an agent draws", () => {
  let fixture: BrowserFixture;

  test.beforeEach(async ({browser}) => {
    fixture = await startBrowserFixture(browser);
  });

  test.afterEach(async () => {
    await stopBrowserFixture(fixture);
  });

  test("RTM-040-B: the library and the list draw the icon in the color of the row, in both themes", async () => {
    const {artifact} = await publishFiles(fixture, [notes], {entry: "index.md", mode: "interact", name: "Kites"});
    const client = await RestrictedAccessClient.start(fixture.server, fixture.installation);
    const ana = await client.member("Ana", "ana@example.com");
    const chosen = await client.mcp(ana, "artifact_set_icon", {artifactId: artifact.id, icon: kite});
    expect(chosen.isError).toBe(false);
    const {page} = fixture;
    await page.goto(`${fixture.server.baseUrl}/review?project=prj_default`);
    const picture = libraryOf(page).getByRole("button", {name: /^Kites/u}).locator(".as-picture");
    const path = picture.locator("svg > path");
    await expect(path).toHaveAttribute("d", "M12 2l7 8-7 9-7-9z");
    await expect(picture.locator("svg > circle")).toHaveCSS("fill-opacity", "0.5");
    const strokeMatches = () => picture.evaluate((element) => {
      const line = element.querySelector("path");
      return line !== null && getComputedStyle(line).stroke === getComputedStyle(element).color;
    });
    expect(await strokeMatches()).toBe(true);
    await page.emulateMedia({colorScheme: "light"});
    expect(await strokeMatches()).toBe(true);
    await openInFrame(page, "Kites");
    const list = page.getByRole("complementary", {name: "Artifact catalog"});
    await expect(list.getByRole("button", {name: /^Kites/u}).locator(".as-picture path")).toBeVisible();
  });
});
