import {expect, test} from "@playwright/test";

import {artifactGuides} from "../../src/mcp/artifact-guide-content.js";
import {
  type BrowserFixture,
  startBrowserFixture,
  stopBrowserFixture,
} from "./browser-fixture.js";
import {htmlPage, PageDataFixture} from "./page-data-fixture.js";

/** The first example in one language of one guide. */
function exampleOf(topic: string, language: string): string {
  const text = artifactGuides.find((guide) => guide.topic === topic)?.text ?? "";
  return text.split(`\`\`\`${language}\n`)[1]?.split("```")[0] ?? "";
}

test.describe("The examples of the guides", () => {
  let fixture: BrowserFixture;
  let pages: PageDataFixture;

  test.beforeEach(async ({browser}) => {
    fixture = await startBrowserFixture(browser);
    pages = await PageDataFixture.start(fixture);
  });

  test.afterEach(() => stopBrowserFixture(fixture));

  test("AGT-011: the diagram follows the theme and scrolls in its container on a narrow screen", async () => {
    const {page} = fixture;
    const published = await pages.publish([htmlPage("index.html", `<head><meta charset="utf-8">
      <meta name="viewport" content="width=device-width"><title>Diagram</title>
      <style>${exampleOf("themes", "css")}
      body { background: var(--background); color: var(--text); font-family: system-ui; }
      figure { margin: 0; }</style></head><body>${exampleOf("diagrams", "html")}</body>`)], null);
    await pages.signIn("Ada Lovelace", "ada@example.test");
    await page.emulateMedia({colorScheme: "light"});
    const preview = await pages.open(published);
    const diagram = preview.getByRole("img", {name: "A failed payment returns to the queue"});
    const label = diagram.getByText("Payment API");
    await expect(preview.locator("body")).toHaveCSS("background-color", "rgb(246, 248, 250)");
    await expect(label).toHaveCSS("fill", "rgb(23, 33, 43)");

    await page.emulateMedia({colorScheme: "dark"});
    await expect(preview.locator("body")).toHaveCSS("background-color", "rgb(16, 22, 29)");
    await expect(label).toHaveCSS("fill", "rgb(228, 234, 240)");

    await page.setViewportSize({height: 800, width: 400});
    const overflows = () => preview.locator("html").evaluate((root) => ({
      container: (root.querySelector("figure > div")?.scrollWidth ?? 0) > root.clientWidth,
      page: root.scrollWidth > root.clientWidth,
    }));
    await expect.poll(overflows).toEqual({container: true, page: false});
  });
});
