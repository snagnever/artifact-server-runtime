import {AxeBuilder} from "@axe-core/playwright";
import {expect, type Page, test} from "@playwright/test";
import {z} from "zod";

import {
  type BrowserFixture,
  libraryOf,
  localLogin,
  startBrowserFixture,
  stopBrowserFixture,
} from "./browser-fixture.js";

const listSchema = z.object({
  artifacts: z.array(z.object({
    artifact: z.object({
      accessSetting: z.string(), currentVersionId: z.string(), id: z.string(), tags: z.array(z.string()),
    }),
  })),
});

/** Send the first request of an AI app that uses the account of the owner. */
async function connectApp({installation, server}: BrowserFixture): Promise<void> {
  const response = await fetch(`${server.baseUrl}/mcp`, {
    body: JSON.stringify({
      id: 1,
      jsonrpc: "2.0",
      method: "initialize",
      params: {capabilities: {}, clientInfo: {name: "codex-mcp-client", version: "1"}, protocolVersion: "2025-06-18"},
    }),
    headers: {
      Accept: "application/json, text/event-stream",
      Authorization: `Bearer ${installation.apiToken}`,
      "Content-Type": "application/json",
    },
    method: "POST",
  });
  expect(response.status).toBe(200);
}

async function artifactsOf(page: Page) {
  const response = await page.request.get(`${new URL(page.url()).origin}/api/v1/artifacts?projectId=prj_default&limit=25`);
  return listSchema.parse(await response.json()).artifacts.map(({artifact}) => artifact);
}

async function expectAccessible(page: Page): Promise<void> {
  // A dialog that still appears has weaker colors.
  await page.evaluate(() => Promise.all(document.getAnimations().map(({finished}) => finished)));
  const {violations} = await new AxeBuilder({page}).withTags(["wcag2a", "wcag2aa"]).analyze();
  expect(violations).toEqual([]);
}

function exampleFrame(page: Page) {
  return page.frameLocator("iframe").frameLocator("iframe");
}

test("ADM-053-B: the first steps connect an AI and open an example that teaches the product", async ({browser}) => {
  const fixture = await startBrowserFixture(browser, {colorScheme: "light"});
  const {page, server} = fixture;
  try {
    await localLogin(fixture, false);
    await expect(page.getByRole("heading", {name: "Connect your AI and ask for your first page"})).toBeVisible();
    await expect(page).toHaveURL(`${server.baseUrl}/review/start`);
    await expectAccessible(page);

    await page.getByRole("button", {name: "Compare with Claude Artifacts"}).click();
    const comparison = page.getByRole("dialog", {name: "What is different from Claude Artifacts"});
    await expect(comparison.getByRole("row")).toHaveCount(5);
    await expectAccessible(page);
    await page.keyboard.press("Escape");

    // The example belongs to the person, and no other person sees it.
    await page.getByRole("button", {name: "See an artifact at work"}).click();
    await page.getByRole("button", {exact: true, name: "Allow"}).click();
    const example = exampleFrame(page);
    await expect(example.getByRole("heading", {level: 1, name: "A weekend in Paraty"})).toBeVisible();
    const [published] = await artifactsOf(page);
    expect(published).toMatchObject({accessSetting: "restricted", tags: ["artifact-lib-example"]});

    // A demonstration writes nothing.
    await example.getByRole("button", {name: "Two AIs, one page"}).click();
    await example.getByRole("button", {name: "See both at work"}).click();
    await expect(example.getByText("Waterproof bag for the phone")).toBeVisible();
    await expect(example.getByText("Nothing was saved.")).toBeVisible();
    await example.getByRole("button", {name: "Undo"}).click();
    await expect(example.getByText("Waterproof bag for the phone")).toHaveCount(0);

    // A mark of the person stays.
    await example.getByRole("checkbox", {name: "Snorkel"}).check();
    await expect(example.getByRole("button", {name: "The group uses it together"}).getByText("✓")).toBeVisible();
    await page.reload();
    await expect(example.getByRole("checkbox", {name: "Snorkel"})).toBeChecked();
    await expect(example.getByRole("listitem").filter({hasText: "Waterproof"})).toHaveCount(0);

    await example.getByRole("button", {name: "The space is yours"}).click();
    await example.getByRole("button", {name: "See the comparison"}).click();
    await expect(comparison).toBeVisible();
    await comparison.getByRole("button", {name: "Connect AI"}).click();
    const connection = page.getByRole("dialog", {name: "Connect your AI"});
    await expect(connection.getByRole("list", {name: "Steps"})).toBeVisible();
    await page.keyboard.press("Escape");

    // The library has the call and the way back to the same example.
    await page.goto(`${server.baseUrl}/review`);
    const library = libraryOf(page);
    await expect(library.getByRole("region", {name: "Connect your AI"})).toBeVisible();
    await expectAccessible(page);
    await library.getByRole("link", {name: "First steps"}).click();
    await page.getByRole("button", {name: "See an artifact at work"}).click();
    await expect(example.getByRole("checkbox", {name: "Snorkel"})).toBeChecked();
    expect(await artifactsOf(page)).toHaveLength(1);

    // An app that connects while the steps are open brings the first requests.
    await page.goto(`${server.baseUrl}/review/settings/help`);
    await page.getByRole("link", {name: "First steps"}).click();
    await page.getByRole("button", {name: "Codex"}).click();
    await expect(connection.getByRole("radio", {name: "Codex"})).toBeChecked();
    await expect(connection.getByRole("status").first()).toContainText("No AI is connected");
    await connectApp(fixture);
    const connected = page.getByRole("dialog", {name: "Codex is connected."});
    await expect(connected.getByRole("list", {name: "Requests to copy"}).getByRole("listitem"))
      .toHaveCount(3, {timeout: 15_000});
    await connected.getByRole("button", {name: "Done"}).click();
    await expect(page.getByRole("heading", {name: "Ask for your first page"})).toBeVisible();
  } finally {
    await stopBrowserFixture(fixture);
  }
});

test("ADM-053-F: the first steps do not come back, and a failed example can be repeated", async ({browser}) => {
  const fixture = await startBrowserFixture(browser);
  const {page, server} = fixture;
  try {
    // Without the list of the connected apps, the library opens.
    await page.route("**/api/v1/ai-connections", (route) => route.fulfill({status: 503}));
    await localLogin(fixture, false);
    await expect(libraryOf(page)).toBeVisible();
    await expect(page.getByRole("region", {name: "Connect your AI"})).toHaveCount(0);
    await page.unroute("**/api/v1/ai-connections");

    await page.goto(`${server.baseUrl}/review`);
    await page.getByRole("link", {name: "Go to the library"}).click();
    await expect(libraryOf(page)).toBeVisible();
    await page.goto(`${server.baseUrl}/review`);
    const call = page.getByRole("region", {name: "Connect your AI"});
    await call.getByRole("button", {name: "Do not show this again"}).click();
    await expect(call).toHaveCount(0);
    await page.reload();
    await expect(libraryOf(page)).toBeVisible();
    await expect(call).toHaveCount(0);

    // A refused publication leaves the button ready.
    await page.goto(`${server.baseUrl}/review/start`);
    const open = page.getByRole("button", {name: "See an artifact at work"});
    await page.route("**/api/v1/uploads", (route) => route.fulfill({status: 503}));
    await open.click();
    await expect(page.getByRole("alert")).toBeVisible();
    await expect(open).toBeEnabled();
    await page.unroute("**/api/v1/uploads");

    // The publication stops before the page can keep its data, and the next click completes it.
    await page.route("**/runtime?*", (route) =>
      route.request().method() === "PUT" ? route.fulfill({status: 503}) : route.continue());
    await open.click();
    await expect(page.getByRole("alert")).toBeVisible();
    await page.unroute("**/runtime?*");
    const [first] = await artifactsOf(page);
    await open.click();
    await page.getByRole("button", {exact: true, name: "Allow"}).click();
    await exampleFrame(page).getByRole("checkbox", {name: "Snorkel"}).check();
    expect((await artifactsOf(page)).map(({id}) => id)).toEqual([first?.id]);

    // A person with a connected AI gets no call.
    await page.evaluate(() => { localStorage.clear(); });
    await connectApp(fixture);
    await page.goto(`${server.baseUrl}/review`);
    await expect(libraryOf(page).getByText("A weekend in Paraty")).toBeVisible();
    await expect(call).toHaveCount(0);
  } finally {
    await stopBrowserFixture(fixture);
  }
});
