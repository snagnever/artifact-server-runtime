import {expect, test} from "@playwright/test";

import {guideText} from "../../src/mcp/artifact-guide-tool.js";
import {
  type BrowserFixture,
  startBrowserFixture,
  stopBrowserFixture,
} from "./browser-fixture.js";
import {htmlPage, PageDataFixture} from "./page-data-fixture.js";

const kitStyles = (guideText("kit") ?? "").split("```css\n")[1]?.split("```")[0] ?? "";

/** A work page with each arrangement of the kit, and one rule of its own. */
const workPage = `<head><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<title>Loans</title><style>${kitStyles} h1 { letter-spacing: 1px; }</style></head>
<body class="work"><header class="cluster"><h1>Loans</h1></header>
<div class="bar"><div class="segments"><button type="button" aria-pressed="true">List</button>
<button type="button" aria-pressed="false">Table</button></div>
<button type="button" class="chip" aria-pressed="true">Cameras 4</button>
<input type="search" aria-label="Search"><button type="button" class="primary">Add</button></div>
<main class="workspace"><div class="stack">
<a class="card category" style="--category: #a44306" href="#c1"><span class="code">C1</span> Canon</a>
<div class="scroll"><table><tr>${"<th>Heading</th>".repeat(16)}</tr></table></div></div>
<aside class="panel"><dl class="facts"><dt>Due</dt><dd class="status bad">4 days late</dd></dl>
<p hidden class="cluster">Secret</p></aside></main></body>`;

test.describe("The design kit", () => {
  let fixture: BrowserFixture;
  let pages: PageDataFixture;

  test.beforeEach(async ({browser}) => {
    fixture = await startBrowserFixture(browser);
    pages = await PageDataFixture.start(fixture);
  });

  test.afterEach(() => stopBrowserFixture(fixture));

  test("AGT-013: the kit follows the theme, yields to the page, and fits a narrow screen", async () => {
    const {page} = fixture;
    const published = await pages.publish([htmlPage("index.html", workPage)], null);
    await pages.signIn("Ada Lovelace", "ada@example.test");
    await page.emulateMedia({colorScheme: "light"});
    const preview = await pages.open(published);
    const body = preview.locator("body");
    await expect(body).toHaveCSS("background-color", "rgb(238, 241, 243)");
    await expect(preview.getByRole("heading", {name: "Loans"})).toHaveCSS("letter-spacing", "1px");
    await expect(preview.getByText("C1")).toHaveCSS("color", "rgb(164, 67, 6)");
    await expect(preview.getByText("Secret")).toBeHidden();

    await page.emulateMedia({colorScheme: "dark"});
    await expect(body).toHaveCSS("background-color", "rgb(18, 24, 29)");
    await expect(preview.getByText("4 days late")).toHaveCSS("color", "rgb(255, 154, 144)");

    await page.setViewportSize({height: 800, width: 400});
    await expect.poll(() => preview.locator("html").evaluate((root) => {
      const top = (selector: string) => root.querySelector(selector)?.getBoundingClientRect().top ?? 0;
      return {
        overflows: root.scrollWidth > root.clientWidth,
        panelIsBelow: top(".panel") > top(".card"),
      };
    })).toEqual({overflows: false, panelIsBelow: true});
  });
});
