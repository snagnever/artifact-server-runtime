import {expect, type FrameLocator, type Page, test} from "@playwright/test";

import {
  type BrowserFixture,
  chooseTheme,
  startBrowserFixture,
  stopBrowserFixture,
} from "./browser-fixture.js";
import {htmlPage, PageDataFixture} from "./page-data-fixture.js";

const styleFile = (path: string, text: string) => ({
  bytes: new TextEncoder().encode(text),
  mediaType: "text/css; charset=utf-8",
  path,
});

/** A page that reads the theme in each way that authors use. */
const themedFiles = [
  htmlPage("index.html", `
    <head>
      <title>Both</title>
      <script>
        window.first = matchMedia("(prefers-color-scheme: dark)").matches;
        window.answers = [];
        const theme = matchMedia("(prefers-color-scheme: dark)");
        theme.addEventListener("change", (event) => window.answers.push(event.matches));
        matchMedia("(prefers-color-scheme: light)").onchange = ({matches}) => window.answers.push("light " + matches);
      </script>
      <style>
        :root { color-scheme: light dark; --inline: light; --nested: light; --scheme: light-dark(rgb(1, 1, 1), rgb(2, 2, 2)); }
        @media (prefers-color-scheme: dark) { :root { --inline: dark; } }
        @supports (color: red) { @media (min-width: 1px) and (prefers-color-scheme: dark) { :root { --nested: dark; } } }
        p { color: var(--scheme); }
      </style>
      <link rel="stylesheet" href="css/site.css">
      <link rel="stylesheet" href="css/dark.css" media="(prefers-color-scheme: dark)">
      <script>window.firstInline = getComputedStyle(document.documentElement).getPropertyValue("--inline");</script>
    </head>
    <p>Text</p><input aria-label="Name" value="">
    <script>
      const later = document.createElement("style");
      later.textContent = "@media (prefers-color-scheme: dark) { :root { --later: dark; } }";
      document.head.append(later);
      const rules = document.createElement("style");
      document.head.append(rules);
      rules.sheet.insertRule("@media (prefers-color-scheme: dark) { :root { --rule: dark; } }");
    </script>`),
  styleFile("css/site.css", ":root { --file: light; } @media (prefers-color-scheme: dark) { :root { --file: dark; } }"),
  styleFile("css/dark.css", ":root { --link: dark; }"),
];

const lightPage = htmlPage("index.html", `
  <head><title>Light</title><style>body { background: rgb(250, 240, 230); color: rgb(20, 20, 20); }</style></head>
  <p>Only light</p>`);

/** What each way to read the theme gives in the open page. */
const themeOf = (page: FrameLocator) => page.locator("html").evaluate((root) => {
  const style = getComputedStyle(root);
  const names = ["inline", "nested", "file", "link", "later", "rule"];
  const values = names.map((name) => style.getPropertyValue(`--${name}`) === "dark");
  const text = getComputedStyle(document.querySelector("p") ?? root).color;
  return [...values, text === "rgb(2, 2, 2)", matchMedia("(prefers-color-scheme: dark)").matches];
});

async function expectTheme(page: FrameLocator, theme: "dark" | "light"): Promise<void> {
  await expect.poll(() => themeOf(page)).toEqual(Array.from({length: 8}, () => theme === "dark"));
}

async function chooseInFullScreen(page: Page, name: "Auto" | "Dark" | "Light"): Promise<void> {
  await page.getByRole("button", {exact: true, name: "More"}).click();
  await page.getByRole("dialog", {name: "Viewer options"}).getByRole("radio", {name}).check();
  await page.keyboard.press("Escape");
}

test.describe("The theme of Review and of its page", () => {
  let fixture: BrowserFixture;
  let pages: PageDataFixture;

  test.beforeEach(async ({browser}) => {
    fixture = await startBrowserFixture(browser, {colorScheme: "light"});
    pages = await PageDataFixture.start(fixture);
  });

  test.afterEach(async () => stopBrowserFixture(fixture));

  const reviewIsDark = () => fixture.page.locator("html").evaluate((root) =>
    getComputedStyle(root).colorScheme === "dark"
  );

  test("RTM-035-B: one choice changes Review and an open page, stays after a reload, and Auto follows the device", async () => {
    const {page} = fixture;
    const published = await pages.publish(themedFiles, null);
    const document = await pages.open(published);
    await expectTheme(document, "light");
    await expect.poll(reviewIsDark).toBe(false);

    // The page stays open: it keeps the typed text and gets one event.
    await document.getByLabel("Name").fill("Ana");
    await chooseTheme(page, "Dark");
    await expectTheme(document, "dark");
    await expect.poll(reviewIsDark).toBe(true);
    await expect(document.getByLabel("Name")).toHaveValue("Ana");
    expect(await document.locator("html").evaluate("window.answers"))
      .toEqual([true, "light false"]);

    // The first script and the first style of the page have the choice.
    await page.goto(`${fixture.server.baseUrl}/artifacts/${published.artifact.id}`);
    await expectTheme(document, "dark");
    expect(await document.locator("html").evaluate("[window.first, window.firstInline]")).toEqual([true, "dark"]);

    // The device changes, and the choice stays.
    await page.emulateMedia({colorScheme: "dark"});
    await expectTheme(document, "dark");
    await chooseInFullScreen(page, "Light");
    await expectTheme(document, "light");
    await expect.poll(reviewIsDark).toBe(false);

    await chooseInFullScreen(page, "Auto");
    await expectTheme(document, "dark");
    await expect.poll(reviewIsDark).toBe(true);
    await page.emulateMedia({colorScheme: "light"});
    await expectTheme(document, "light");
    await expect.poll(reviewIsDark).toBe(false);
  });

  test("RTM-035-F: a page with one theme does not change, and the value of an earlier version is not a choice of dark", async () => {
    const {page} = fixture;
    const published = await pages.publish([lightPage], null);
    const document = await pages.open(published);
    const colors = () => document.locator("body").evaluate((body) => {
      const {backgroundColor, color} = getComputedStyle(body);
      return [backgroundColor, color];
    });
    await expect(document.locator("p")).toHaveText("Only light");
    await chooseTheme(page, "Dark");
    await expect.poll(reviewIsDark).toBe(true);
    expect(await colors()).toEqual(["rgb(250, 240, 230)", "rgb(20, 20, 20)"]);

    // Earlier versions stored "moon" for each person, also without a choice.
    for (const [stored, dark] of [["moon", false], ["dawn", false], ["other", false], ["dark", true]] as const) {
      // eslint-disable-next-line no-await-in-loop
      await page.evaluate((value) => localStorage.setItem("artifact-review-theme", value), stored);
      // eslint-disable-next-line no-await-in-loop
      await page.reload();
      // eslint-disable-next-line no-await-in-loop
      await expect(document.locator("p")).toHaveText("Only light");
      // eslint-disable-next-line no-await-in-loop
      await expect.poll(reviewIsDark).toBe(dark);
    }
  });
});
