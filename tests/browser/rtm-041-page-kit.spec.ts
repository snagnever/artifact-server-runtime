import {createHash} from "node:crypto";

import {expect, test} from "@playwright/test";

import {fetchLoopbackContent} from "../support/fetch-loopback-content.js";
import {
  type BrowserFixture,
  startBrowserFixture,
  stopBrowserFixture,
} from "./browser-fixture.js";
import {htmlPage, PageDataFixture} from "./page-data-fixture.js";

const page = htmlPage("index.html", `<head><meta charset="utf-8"><title>Kit</title>
<link rel="stylesheet" href="/.artifactserver/kit/1.css">
<style>:root { --accent: #1d6b3a; }</style></head>
<body><main class="page narrow"><button type="button" class="primary">Save</button></main></body>`);

/** Published pages use this file, so a change of the kit needs a new file name. */
const publishedStyles = "943f06f44353bcdb2e4912143b3ab710174852f86c9b80c141294a563fec392b";

test.describe("The base style sheet of the server", () => {
  let fixture: BrowserFixture;
  let pages: PageDataFixture;

  test.beforeEach(async ({browser}) => {
    fixture = await startBrowserFixture(browser);
    pages = await PageDataFixture.start(fixture);
  });

  test.afterEach(() => stopBrowserFixture(fixture));

  test("RTM-041-B: a page gets the style sheet in Review without a request, and in the public page", async () => {
    const requested: string[] = [];
    fixture.context.on("request", (request) => requested.push(new URL(request.url()).pathname));
    await fixture.page.emulateMedia({colorScheme: "light"});
    await pages.signIn("Ada Lovelace", "ada@example.test");
    const preview = await pages.open(await pages.publish([page]));
    const button = preview.getByRole("button", {name: "Save"});
    await expect(button).toHaveCSS("background-color", "rgb(29, 107, 58)");
    await expect(preview.locator("body")).toHaveCSS("background-color", "rgb(238, 241, 243)");
    // The built-in browser of Claude Desktop would cancel this request.
    expect(requested.filter((path) => path.startsWith("/.artifactserver/"))).toEqual([]);

    const published = await pages.publish([page], null, "public_link");
    await fixture.page.goto(published.links.version);
    await expect(fixture.page.locator("body")).toHaveCSS("background-color", "rgb(238, 241, 243)");
    expect(requested).toContain("/.artifactserver/kit/1.css");

    // An agent downloads the same file for a test on its own computer.
    const local = await fetch(`${fixture.server.baseUrl}/page-kit/1.css`);
    const delivered = await fetchLoopbackContent(
      new URL("/.artifactserver/kit/1.css", published.links.version),
    );
    expect(delivered.headers.get("Access-Control-Allow-Origin")).toBe("*");
    expect(await delivered.text()).toBe(await local.text());
  });

  test("RTM-041-F: the content of a published style sheet stays, and the address gives no other file", async () => {
    const published = await pages.publish([page], null, "public_link");
    const read = (name: string) =>
      fetchLoopbackContent(new URL(`/.artifactserver/kit/${name}`, published.links.version).href);
    const missing = await Promise.all(
      ["2.css", "1.js", "review.html", "%2e%2e/page-runtime.js", "..%2Freview.html"]
        .map(async (name) => (await read(name)).status),
    );
    expect(new Set(missing)).toEqual(new Set([404]));
    expect((await fetch(`${fixture.server.baseUrl}/page-kit/review.html`)).status).toBe(404);

    const digest = createHash("sha256").update(await (await read("1.css")).text()).digest("hex");
    expect(digest).toBe(publishedStyles);
  });
});
