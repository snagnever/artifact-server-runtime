import {readFile} from "node:fs/promises";

import {expect, test} from "@playwright/test";

import {pageScriptHosts} from "../../src/core/page-resource-hosts.js";
import {
  type BrowserFixture,
  startBrowserFixture,
  stopBrowserFixture,
} from "./browser-fixture.js";
import {htmlPage, PageDataFixture} from "./page-data-fixture.js";

const fontStylesheet = "https://fonts.googleapis.com/css2?family=Probe&display=swap";
const fontFile = "https://fonts.gstatic.com/s/probe/v1/probe.woff2";
const scripts = pageScriptHosts.map((host) => new URL("probe@1.0.0/probe.js", host).href);

/**
 * Show each result in the page, and each address that the browser refused. The
 * requests start with a click: Playwright can miss a request that a new frame
 * sends before the route of the test applies to it.
 */
const report = `<button type="button" id="load">Load</button><ul id="results"></ul><script>
  const onLoad = (listener) => document.querySelector("#load").addEventListener("click", listener);
  const report = (text) => {
    const item = document.createElement("li");
    item.textContent = text;
    document.querySelector("#results").append(item);
  };
  const add = (name, attributes) =>
    document.body.append(Object.assign(document.createElement(name), attributes));
  addEventListener("securitypolicyviolation", ({blockedURI, effectiveDirective}) =>
    report("blocked " + effectiveDirective + " " + blockedURI));
</script>`;

const permittedPage = htmlPage("index.html", `<body>${report}
<h1 style="font-family: Probe, serif">Title</h1><script>
  onLoad(() => {
    for (const src of ${JSON.stringify(scripts)}) add("script", {src});
    add("link", {
      href: ${JSON.stringify(fontStylesheet)},
      onload: () => document.fonts.load("16px Probe").then(
        (fonts) => report("fonts " + fonts.map(({status}) => status).join()),
        ({message}) => report("font failed: " + message)),
      rel: "stylesheet",
    });
  });
</script></body>`);

/** Each request that the policy must refuse, with its directive. */
const refused = [
  ["connect-src", "https://cdn.jsdelivr.net/npm/data.json"],
  ["img-src", "https://cdn.jsdelivr.net/npm/image.png"],
  ["frame-src", "https://unpkg.com/frame.html"],
  ["script-src-elem", "https://cdn.jsdelivr.net/gh/someone/script.js"],
  ["script-src-elem", "https://fonts.googleapis.com/script.js"],
  ["script-src-elem", "https://example.com/script.js"],
  ["style-src-elem", "https://example.com/style.css"],
  ["font-src", "https://example.com/font.woff2"],
] as const;

const refusedPage = htmlPage("index.html", `<body>${report}<script>
  const create = {
    "connect-src": (address) => fetch(address).catch(() => {}),
    "font-src": (address) => new FontFace("Other", "url(" + address + ")").load().catch(() => {}),
    "frame-src": (src) => add("iframe", {src}),
    "img-src": (src) => add("img", {src}),
    "script-src-elem": (src) => add("script", {src}),
    "style-src-elem": (href) => add("link", {href, rel: "stylesheet"}),
  };
  onLoad(() => {
    for (const [directive, address] of ${JSON.stringify(refused)}) create[directive](address);
  });
</script></body>`);

test.describe("The public hosts of a page with data", () => {
  let fixture: BrowserFixture;
  let pages: PageDataFixture;
  let requested: string[];

  test.beforeEach(async ({browser}) => {
    fixture = await startBrowserFixture(browser);
    pages = await PageDataFixture.start(fixture);
    requested = [];
    const font = await readFile(new URL(
      "../../apps/web/node_modules/@fontsource/atkinson-hyperlegible-mono/files/atkinson-hyperlegible-mono-latin-400-normal.woff2",
      import.meta.url,
    ));
    const headers = {"Access-Control-Allow-Origin": "*"};
    // No request of this test leaves the computer.
    await fixture.context.route((url) => url.protocol === "https:", (route) => {
      const address = route.request().url();
      requested.push(address);
      if (address === fontFile) {
        return route.fulfill({body: font, contentType: "font/woff2", headers});
      }
      return address === fontStylesheet
        ? route.fulfill({
          body: `@font-face { font-family: Probe; src: url("${fontFile}") format("woff2"); }`,
          contentType: "text/css",
          headers,
        })
        : route.fulfill({
          body: `report("ran " + ${JSON.stringify(address)});`,
          contentType: "text/javascript",
          headers,
        });
    });
    await pages.signIn("Ada Lovelace", "ada@example.test");
  });

  test.afterEach(() => stopBrowserFixture(fixture));

  test("RTM-027-B: a page with a declaration uses Google Fonts and a script of each permitted host", async () => {
    const preview = await pages.open(await pages.publish([permittedPage]));
    const results = preview.locator("#results li");
    await preview.getByRole("button", {name: "Load"}).click();
    await expect(results.filter({hasText: "fonts loaded"})).toHaveCount(1);
    await expect(results.filter({hasText: /^ran /u})).toHaveCount(scripts.length);
    await expect(results.filter({hasText: "blocked"})).toHaveCount(0);
    expect(requested.toSorted()).toEqual([...scripts, fontStylesheet, fontFile].toSorted());
  });

  test("RTM-027-F: the browser refuses other uses of a listed host, another path, and another host", async () => {
    const preview = await pages.open(await pages.publish([refusedPage]));
    const results = preview.locator("#results li");
    await preview.getByRole("button", {name: "Load"}).click();
    await expect(results).toHaveCount(refused.length);
    // The browser reports only the origin of some addresses.
    await Promise.all(refused.map(([directive, address]) =>
      expect(results.filter({hasText: `blocked ${directive} ${new URL(address).origin}`}))
        .not.toHaveCount(0)));
    expect(requested).toEqual([]);
  });
});
