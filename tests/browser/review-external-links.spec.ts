import {expect, type FrameLocator, test} from "@playwright/test";

import {
  type BrowserFixture,
  startBrowserFixture,
  stopBrowserFixture,
} from "./browser-fixture.js";
import {htmlPage, PageDataFixture, pollDeclaration} from "./page-data-fixture.js";

const linksPage = htmlPage("index.html", `
  <head><title>Links</title></head>
  <h1>Links</h1>
  <a id="plain" href="https://other.test/plain?a=1#part">Plain</a>
  <a id="tab" href="https://other.test/tab" target="_blank"><b>New tab</b></a>
  <a id="kept" href="https://other.test/kept">Kept by the page</a>
  <a id="script" href="javascript:document.title='changed'">Script</a>
  <a id="inside" href="more.html">Inside</a>
  <script>
    document.getElementById("kept").addEventListener("click", (event) => {
      event.preventDefault();
      event.target.textContent = "Handled";
    });
  </script>`);
const morePage = htmlPage("more.html", "<h1>More</h1>");

const click = (preview: FrameLocator, id: string) => preview.locator(`#${id}`).click();

test.describe("Links to other sites in Review", () => {
  let fixture: BrowserFixture;
  let pages: PageDataFixture;
  let opened: string[];

  test.beforeEach(async ({browser}) => {
    fixture = await startBrowserFixture(browser);
    pages = await PageDataFixture.start(fixture);
    await pages.signIn("Ada", "ada@example.test");
    await fixture.context.route("https://other.test/**", (route) =>
      route.fulfill({body: "Other site", contentType: "text/plain"}));
    opened = [];
    fixture.context.on("page", (tab) => {
      void tab.waitForURL("https://other.test/**").then(() => opened.push(tab.url()));
    });
  });

  test.afterEach(() => stopBrowserFixture(fixture));

  test("CMT-022: a link to another site opens in a new tab, and the page stays in Review", async () => {
    const preview = await pages.open(await pages.publish([linksPage, morePage], null));
    await expect(preview.locator("h1")).toHaveText("Links");

    await click(preview, "plain");
    await expect.poll(() => opened).toEqual(["https://other.test/plain?a=1#part"]);
    await click(preview, "tab");
    await expect.poll(() => opened)
      .toEqual(["https://other.test/plain?a=1#part", "https://other.test/tab"]);
    await click(preview, "kept");
    await expect(preview.locator("#kept")).toHaveText("Handled");
    await click(preview, "script");
    await click(preview, "inside");
    await expect(preview.locator("h1")).toHaveText("More");
    expect(opened).toHaveLength(2);
  });

  test("CMT-022: a page opens no tab without a click of the person", async () => {
    const preview = await pages.open(await pages.publish([
      htmlPage("index.html", `
        <a id="link" href="https://other.test/alone">Other site</a>
        <p id="state">Waiting</p>
        <script>
          const link = document.getElementById("link");
          const state = document.getElementById("state");
          setTimeout(() => { link.click(); state.textContent = "Clicked"; }, 7_000);
        </script>`),
    ], null));
    // A check of Playwright in a frame counts as a click for five seconds. So
    // make no check until the page has used its link.
    await fixture.page.waitForTimeout(8_000);
    expect(fixture.context.pages()).toHaveLength(1);
    await expect(preview.locator("#state")).toHaveText("Clicked");
  });

  test("CMT-022: a page with stored data cannot open another site", async () => {
    const preview = await pages.open(
      await pages.publish([linksPage, morePage], pollDeclaration),
    );
    await click(preview, "tab");
    // The page can also send the message of the link itself.
    await preview.locator("h1").evaluate((heading) => {
      heading.addEventListener("click", () => {
        window.parent.postMessage(
          {kind: "external", target: "https://other.test/sent", type: "as-document-link"},
          "*",
        );
        heading.textContent = "Sent";
      });
    });
    await click(preview, "tab");
    await preview.locator("h1").click();
    await expect(preview.locator("h1")).toHaveText("Sent");
    await fixture.page.waitForTimeout(500);
    expect(opened).toEqual([]);
    expect(fixture.context.pages()).toHaveLength(1);
  });
});
