import {expect, test} from "@playwright/test";
import {z} from "zod";

import {
  type BrowserFixture,
  localLogin,
  startBrowserFixture,
  stopBrowserFixture,
} from "./browser-fixture.js";
import {htmlPage, PageDataFixture, previewOf} from "./page-data-fixture.js";
import {publishFiles} from "./review-files-fixture.js";

const reportSchema = z.object({
  pageReport: z.object({
    errors: z.array(z.record(z.string(), z.unknown())),
    openedAt: z.string(),
  }).nullable(),
}).loose();

const brokenPage = htmlPage("pages/index.html", `
  <title>Costs</title>
  <h1>Costs</h1>
  <img src="../images/missing.png" alt="">
  <script src="https://code.example.com/chart.js"></script>
  <script src="app.js"></script>
  <script>
    setInterval(() => { throw new Error("The same error"); }, 50);
    Promise.reject(new TypeError("No rows"));
  </script>
  <button onclick="document.querySelector('#total').textContent = 1">Add</button>`);
const brokenScript = {
  bytes: new TextEncoder().encode("const rows = [];\nshowTotal(rows);\n"),
  mediaType: "text/javascript",
  path: "pages/app.js",
};

test("RTM-031-B: the owner sees the errors of the page in Review, and the agent reads them until a new version opens without errors", async ({browser}) => {
  const fixture: BrowserFixture = await startBrowserFixture(browser);
  try {
    await localLogin(fixture);
    const {page} = fixture;
    const {client} = await PageDataFixture.start(fixture);
    const agent = {id: "agent", memberId: null, token: fixture.installation.apiToken};
    const readReport = async (artifactId: string) => {
      const {isError, structured} = await client.mcp(agent, "artifact_get", {artifactId});
      expect(isError).toBe(false);
      return reportSchema.parse(structured).pageReport;
    };
    const first = await publishFiles(fixture, [brokenPage, brokenScript], {
      entry: "pages/index.html",
      mode: "interact",
    });
    const {id} = first.artifact;
    expect(await readReport(id)).toBeNull();

    await page.goto(`${fixture.server.baseUrl}/review?project=${first.artifact.projectId}&artifact=${id}`);
    await previewOf(page).getByRole("button", {name: "Add"}).click();
    await page.getByRole("tab", {name: "Details"}).click();
    const section = page.locator(".as-inspector-section").filter({hasText: "Page errors"});
    await expect(section.getByRole("listitem")).toHaveCount(6);
    await expect(section).toContainText("ReferenceError: showTotal is not defined");
    await expect(section).toContainText("app.js:2");

    const shared = {path: "pages/index.html"};
    await expect.poll(async () => (await readReport(id))?.errors.length).toBe(6);
    expect((await readReport(id))?.errors).toEqual(expect.arrayContaining([
      {
        ...shared,
        kind: "resource",
        line: null,
        message: "The file of <img> did not load.",
        source: "/images/missing.png",
      },
      {
        ...shared,
        kind: "blocked",
        line: null,
        message: "Review blocks this address (script-src-elem).",
        source: "https://code.example.com/chart.js",
      },
      {
        ...shared,
        kind: "script",
        line: 2,
        message: "Uncaught ReferenceError: showTotal is not defined",
        source: "app.js",
      },
      {
        ...shared,
        kind: "script",
        line: 8,
        message: "Uncaught Error: The same error",
        source: null,
      },
      {
        ...shared,
        kind: "script",
        line: null,
        message: "Unhandled rejection: TypeError: No rows",
        source: null,
      },
    ]));
    // The address of the content host is private and temporary.
    expect(JSON.stringify(await readReport(id))).not.toContain(new URL(fixture.server.baseUrl).port);

    await publishFiles(fixture, [htmlPage("index.html", "<title>Costs</title><h1>Correct</h1>")], {previous: first});
    expect(await readReport(id)).toBeNull();
    await expect(previewOf(page).getByRole("heading", {name: "Correct"})).toBeVisible({timeout: 20_000});
    await expect(section).toContainText("The page has no errors.");
    await expect.poll(async () => (await readReport(id))?.errors).toEqual([]);
  } finally {
    await stopBrowserFixture(fixture);
  }
});
