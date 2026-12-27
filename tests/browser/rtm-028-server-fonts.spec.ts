import {expect, test} from "@playwright/test";

import {fetchLoopbackContent} from "../support/fetch-loopback-content.js";
import {
  type BrowserFixture,
  startBrowserFixture,
  stopBrowserFixture,
} from "./browser-fixture.js";
import {htmlPage, PageDataFixture} from "./page-data-fixture.js";

const families = [
  "Archivo",
  "Barlow Condensed",
  "Courier Prime",
  "Fraunces",
  "IBM Plex Mono",
  "IBM Plex Sans",
  "Nunito Sans",
  "Source Serif 4",
];

/** Load the regular and the strong weight of each family, with and without an accent. */
const fontPage = htmlPage("index.html", `<head>
<link rel="stylesheet" href="/.artifactserver/fonts/fonts.css"></head>
<body><pre id="result"></pre><script>
  addEventListener("load", async () => {
    const loaded = [];
    for (const family of ${JSON.stringify(families)}) {
      const styles = [400, 600].map((weight) => weight + ' 16px "' + family + '"');
      const fonts = await Promise.all(styles.map((style) => document.fonts.load(style, "ação Ł")));
      if (fonts.every((faces) => faces.length === 2)) loaded.push(family);
    }
    document.querySelector("#result").textContent = JSON.stringify(loaded);
  });
</script></body>`);

test.describe("The fonts of the server", () => {
  let fixture: BrowserFixture;
  let pages: PageDataFixture;

  test.beforeEach(async ({browser}) => {
    fixture = await startBrowserFixture(browser);
    pages = await PageDataFixture.start(fixture);
  });

  test.afterEach(() => stopBrowserFixture(fixture));

  test("RTM-028-B: a page with data and a public page show each family without another host", async () => {
    const outside: string[] = [];
    fixture.context.on("request", (request) => {
      const {hostname, protocol} = new URL(request.url());
      const local = hostname === "127.0.0.1" || hostname.endsWith(".localhost");
      if (protocol.startsWith("http") && !local) outside.push(request.url());
    });
    await pages.signIn("Ada Lovelace", "ada@example.test");
    const preview = await pages.open(await pages.publish([fontPage]));
    await expect(preview.locator("#result")).toHaveText(JSON.stringify(families));

    const published = await pages.publish([fontPage], null, "public_link");
    await fixture.page.goto(published.links.version);
    await expect(fixture.page.locator("#result")).toHaveText(JSON.stringify(families));
    expect(outside).toEqual([]);
  });

  test("RTM-028-F: the address gives no other file of the application, and the licenses stay with the fonts", async () => {
    const published = await pages.publish([fontPage], null, "public_link");
    const read = (name: string) =>
      fetchLoopbackContent(new URL(`/.artifactserver/fonts/${name}`, published.links.version).href);

    const missing = await Promise.all([
      "unknown.woff2",
      "review.html",
      "..%2Freview.html",
      "%2e%2e/page-runtime.js",
      "page-runtime.js",
    ].map(async (name) => (await read(name)).status));
    expect(new Set(missing)).toEqual(new Set([404]));

    const licenses = await read("licenses.txt");
    expect(licenses.headers.get("Content-Type")).toBe("text/plain; charset=utf-8");
    expect((await licenses.text()).match(/SIL OPEN FONT LICENSE Version 1\.1/gu))
      .toHaveLength(families.length);
  });
});
