import {expect, type Locator, test} from "@playwright/test";
import {z} from "zod";

import {
  type BrowserFixture,
  chooseTheme,
  startBrowserFixture,
  stopBrowserFixture,
} from "./browser-fixture.js";
import {htmlPage, PageDataFixture, previewOf} from "./page-data-fixture.js";

const plainPage = htmlPage("index.html", "<head><title>Plain</title></head><p>Plain text</p>");

const bothSchemesPage = htmlPage("index.html", `
  <head><title>Both</title><style>:root { color-scheme: light dark; }</style></head>
  <p>Text of both schemes</p>`);

const metaPage = htmlPage("index.html", `
  <head><title>Meta</title><meta name="color-scheme" content="light dark"></head>
  <p>Schemes of the meta element</p>`);

const darkPage = htmlPage("index.html", `
  <head><title>Dark</title><style>:root { color-scheme: dark; }</style></head>
  <p>Light text</p>`);

const brightnessSchema = z.number().min(0).max(255);

test.describe("The background of a page in Review", () => {
  let fixture: BrowserFixture;
  let pages: PageDataFixture;

  test.beforeEach(async ({browser}) => {
    fixture = await startBrowserFixture(browser, {colorScheme: "light"});
    pages = await PageDataFixture.start(fixture);
  });

  test.afterEach(async () => stopBrowserFixture(fixture));

  /** Read the brightness of the first pixel that the browser drew. */
  async function brightnessOf(element: Locator): Promise<number> {
    const picture = (await element.screenshot()).toString("base64");
    const blank = await fixture.page.context().newPage();
    try {
      return brightnessSchema.parse(await blank.evaluate(async (source) => {
        const image = new Image();
        image.src = `data:image/png;base64,${source}`;
        await image.decode();
        const canvas = document.createElement("canvas");
        const context = canvas.getContext("2d");
        context?.drawImage(image, 0, 0);
        const [red = 0, green = 0, blue = 0] = context?.getImageData(2, 2, 1, 1).data ?? [];
        return Math.round((red + green + blue) / 3);
      }, picture));
    } finally {
      await blank.close();
    }
  }

  test("a page without a background is white in the dark theme, and a page with a dark scheme is dark", async () => {
    const [plain, both, meta, dark] = [
      await pages.publish([plainPage]),
      await pages.publish([bothSchemesPage]),
      await pages.publish([metaPage]),
      await pages.publish([darkPage]),
    ];
    const text = previewOf(fixture.page).locator("p");

    await pages.open(plain);
    await expect(text).toHaveText("Plain text");
    await chooseTheme(fixture.page, "Dark");
    expect(await fixture.page.evaluate(() =>
      getComputedStyle(document.documentElement).colorScheme
    )).toBe("dark");
    expect(await brightnessOf(text)).toBe(255);

    await pages.open(both);
    await expect(text).toHaveText("Text of both schemes");
    expect(await brightnessOf(text)).toBeLessThan(60);

    await pages.open(meta);
    await expect(text).toHaveText("Schemes of the meta element");
    expect(await brightnessOf(text)).toBeLessThan(60);

    await pages.open(dark);
    await expect(text).toHaveText("Light text");
    expect(await brightnessOf(text)).toBeLessThan(60);
  });
});
