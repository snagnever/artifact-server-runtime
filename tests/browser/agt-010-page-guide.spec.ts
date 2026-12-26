import {expect, test} from "@playwright/test";

import {
  type BrowserFixture,
  startBrowserFixture,
  stopBrowserFixture,
} from "./browser-fixture.js";
import {htmlPage, PageDataFixture} from "./page-data-fixture.js";

/** A page that tries each function that the guide `pages` names. */
const probePage = `<head><meta charset="utf-8"><title>Limits</title>
<link rel="stylesheet" href="css/site.css"></head>
<body><h1>Limits</h1><a href="#end">End</a>
<a href="https://example.com/" target="_blank">Other site</a>
<form><button>Send</button></form><button type="button" id="copy">Copy</button>
<ul id="results"></ul><img src="mark.svg" alt=""><div style="height: 3000px"></div><h2 id="end">The end</h2>
<script>
const report = (name, value) => {
  const item = document.createElement("li");
  item.textContent = name + ": " + value;
  document.querySelector("#results").append(item);
};
const attempt = (name, operation) => {
  try { operation(); report(name, "works"); } catch (cause) { report(name, cause.name); }
};
document.addEventListener("securitypolicyviolation", ({violatedDirective, blockedURI}) =>
  report("blocked", violatedDirective + " " + new URL(blockedURI).host));
document.head.append(Object.assign(document.createElement("link"),
  {href: "https://fonts.googleapis.com/css2?family=Inter", rel: "stylesheet"}));
attempt("localStorage", () => localStorage.setItem("a", "b"));
attempt("sessionStorage", () => sessionStorage.setItem("a", "b"));
attempt("cookie", () => { document.cookie = "a=b"; });
attempt("pushState", () => history.pushState({}, "", "#x"));
report("confirm", confirm("Continue?"));
fetch("data.json").then((response) => response.json()).then(({value}) => report("own file", value));
fetch("https://example.com/").catch(({name}) => report("other host", name));
document.querySelector("form").addEventListener("submit", () => report("submit", "occurred"));
document.querySelector("#copy").addEventListener("click", () => {
  report("execCommand", document.execCommand("copy"));
  navigator.clipboard.writeText("a").catch(({name}) => report("clipboard", name));
});
addEventListener("load", () => {
  const canvas = document.createElement("canvas");
  canvas.getContext("2d").drawImage(document.querySelector("img"), 0, 0);
  attempt("canvas export", () => canvas.toDataURL());
});
</script><script src="https://cdn.jsdelivr.net/npm/a.js"></script></body>`;

const textFile = (path: string, mediaType: string, content: string) =>
  ({bytes: new TextEncoder().encode(content), mediaType, path});

test.describe("The page guide", () => {
  let fixture: BrowserFixture;
  let pages: PageDataFixture;

  test.beforeEach(async ({browser}) => {
    fixture = await startBrowserFixture(browser);
    pages = await PageDataFixture.start(fixture);
  });

  test.afterEach(() => stopBrowserFixture(fixture));

  test("AGT-010: Review blocks and permits what the guide says", async () => {
    const {page} = fixture;
    const published = await pages.publish([
      htmlPage("index.html", probePage),
      textFile("css/site.css", "text/css; charset=utf-8", "h1 { color: rgb(1, 2, 3); }"),
      textFile("data.json", "application/json", JSON.stringify({value: "works"})),
      textFile("mark.svg", "image/svg+xml", '<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"/>'),
    ], null);
    await pages.signIn("Ada Lovelace", "ada@example.test");
    const preview = await pages.open(published);
    const results = preview.locator("#results");

    await Promise.all([
      "localStorage: SecurityError",
      "sessionStorage: SecurityError",
      "cookie: SecurityError",
      "pushState: SecurityError",
      "confirm: false",
      "own file: works",
      "other host: TypeError",
      "canvas export: SecurityError",
      "blocked: style-src-elem fonts.googleapis.com",
      "blocked: script-src-elem cdn.jsdelivr.net",
    ].map((line) => expect(results).toContainText(line)));
    await expect(preview.getByRole("heading", {name: "Limits"})).toHaveCSS("color", "rgb(1, 2, 3)");

    await preview.getByRole("button", {name: "Copy"}).click();
    await expect(results).toContainText("execCommand: true");
    await expect(results).toContainText("clipboard: NotAllowedError");
    await preview.getByRole("button", {name: "Send"}).click();
    await page.context().route("https://example.com/", (route) => route.fulfill({body: "Other site"}));
    const otherSite = page.context().waitForEvent("page");
    await preview.getByRole("link", {name: "Other site"}).click();
    await (await otherSite).waitForURL("https://example.com/");
    await preview.getByRole("link", {name: "End"}).click();
    await expect(preview.getByRole("heading", {name: "The end"})).toBeInViewport();
    await expect(results).not.toContainText("submit");
    expect(page.context().pages()).toHaveLength(2);
  });
});
