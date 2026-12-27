import {readFile} from "node:fs/promises";

import {AxeBuilder} from "@axe-core/playwright";
import {expect, type Page, test} from "@playwright/test";

import {startBrowserFixture, stopBrowserFixture} from "./browser-fixture.js";
import {htmlPage, PageDataFixture} from "./page-data-fixture.js";

const page = htmlPage("index.html", "<title>Costs</title><h1>Costs</h1>");
const details = (review: Page) =>
  review.locator(".as-inspector-section").filter({
    has: review.getByRole("heading", {exact: true, name: "Statistics"}),
  });

test("ADM-012-B ADM-013-B: a visit counts for the owner with the name of the person, and an administrator sees the list, its file, and hides the names", async ({browser}) => {
  const fixture = await startBrowserFixture(browser);
  const ownerContext = await browser.newContext();
  const visitorContext = await browser.newContext();
  try {
    const data = await PageDataFixture.start(fixture);
    const {baseUrl} = fixture.server;
    const published = await data.publish([page], null, "public_link");
    const {id, projectId} = published.artifact;
    const ben = await data.signIn("Ben", "ben@example.com");
    const review = `${baseUrl}/review?project=${projectId}&artifact=${id}`;

    const visited = fixture.page.waitForResponse((response) =>
      response.url().includes(`/artifacts/${id}/views`));
    await fixture.page.goto(review);
    expect((await visited).status()).toBe(204);
    await fixture.page.getByRole("tab", {name: "Details"}).click();
    await expect(details(fixture.page)).toHaveText(/The owner can see that you opened this artifact/u);
    await expect(details(fixture.page)).not.toContainText("Views");

    // A person without an account opens the public link.
    const visitor = await visitorContext.newPage();
    await visitor.goto(`${baseUrl}/artifacts/${id}`);
    await expect(visitor.getByRole("heading", {name: "Costs"})).toBeVisible();

    const owner = await ownerContext.newPage();
    await owner.goto(baseUrl);
    await expect(owner).toHaveURL(/\/review\?project=prj_default/u);
    await owner.goto(review);
    await owner.getByRole("tab", {name: "Details"}).click();
    await expect(details(owner)).toContainText(/Views\s*1/u);
    await expect(details(owner)).toContainText(/People\s*1/u);
    await expect(details(owner)).toContainText(/Public link views\s*1/u);
    await expect(details(owner).getByRole("list", {name: "Opened by"}).getByRole("listitem"))
      .toContainText([ben.name]);

    await owner.goto(`${baseUrl}/review/settings`);
    await owner.getByRole("navigation", {name: "Settings"})
      .getByRole("link", {name: "Statistics"}).click();
    const row = owner.getByRole("row").filter({hasText: published.artifact.name});
    await expect(row.getByRole("cell")).toHaveCount(6);
    await expect(row).not.toContainText(ben.name);
    const checks = await new AxeBuilder({page: owner}).withTags(["wcag2a", "wcag2aa"]).analyze();
    expect(checks.violations).toEqual([]);
    const download = owner.waitForEvent("download");
    await owner.getByRole("button", {name: "Download CSV"}).click();
    const file = await download;
    expect(file.suggestedFilename()).toBe("artifact-statistics.csv");
    expect(await readFile(await file.path(), "utf8")).toContain(`,1,1,0,1,`);

    const setting = owner.getByRole("checkbox", {name: "Owners see who opened their artifacts"});
    await expect(setting).toBeChecked();
    await setting.click();
    await expect(setting).not.toBeChecked();
    await expect(setting).toBeEnabled();
    await owner.reload();
    await expect(setting).not.toBeChecked();
    await owner.goto(review);
    await owner.getByRole("tab", {name: "Details"}).click();
    await expect(details(owner)).toContainText(/Views\s*1/u);
    await expect(details(owner)).not.toContainText(ben.name);
  } finally {
    await visitorContext.close();
    await ownerContext.close();
    await stopBrowserFixture(fixture);
  }
});
