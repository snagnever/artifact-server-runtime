import {AxeBuilder} from "@axe-core/playwright";
import {expect, test} from "@playwright/test";
import {z} from "zod";

import {publishNew} from "../support/publishing.js";
import {
  type BrowserFixture,
  startBrowserFixture,
  stopBrowserFixture,
} from "./browser-fixture.js";
import {htmlPage, PageDataFixture} from "./page-data-fixture.js";
import {serveWorkspaces} from "./workspace-answers.js";

const publicAnswerSchema = z.object({name: z.string()}).loose();

test.describe("The control of public links", () => {
  let fixture: BrowserFixture;

  test.beforeEach(async ({browser}) => {
    fixture = await startBrowserFixture(browser);
  });

  test.afterEach(() => stopBrowserFixture(fixture));

  const publish = async (name: string) => (await publishNew(
    fixture.server,
    fixture.installation,
    {
      accessSetting: "public_link",
      content: `<h1>${name}</h1>`,
      idempotencyKey: crypto.randomUUID(),
      name,
    },
  )).body;
  const expectNoViolations = async () => {
    const result = await new AxeBuilder({page: fixture.page})
      .withTags(["wcag2a", "wcag2aa"]).analyze();
    expect(result.violations).toEqual([]);
  };

  test("an admin closes a link, keeps it closed, and allows it again", async () => {
    const {page, server} = fixture;
    await publish("Launch");
    await publish("Survey");
    await page.setViewportSize({height: 900, width: 390});
    await page.goto(`${server.baseUrl}/review/settings/public-links`);
    const row = page.getByRole("row").filter({hasText: "Launch"});
    const blocked = page.getByRole("region", {name: "Blocked links"});
    await expect(row).toBeVisible();
    await expect(blocked).toHaveCount(0);

    await row.getByRole("button", {name: "Close link"}).click();
    const dialog = page.getByRole("dialog");
    const keep = dialog.getByRole("checkbox", {name: "Keep closed"});
    await expect(keep).toBeChecked();
    await expect(keep).toHaveAccessibleDescription("Only an admin can allow a public link again.");
    await expectNoViolations();
    await dialog.getByRole("button", {name: "Close link"}).click();
    await expect(dialog).toBeHidden();
    await expect(row).toHaveCount(0);
    await expect(blocked.getByRole("listitem")).toHaveCount(1);
    await expect(blocked.getByRole("listitem")).toContainText("Launch");
    await expect(blocked.getByRole("listitem")).toContainText("Default · Blocked on");
    await expectNoViolations();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);

    // Without the block, the link only closes.
    await page.getByRole("row").filter({hasText: "Survey"})
      .getByRole("button", {name: "Close link"}).click();
    await keep.click();
    await expect(keep).not.toBeChecked();
    await dialog.getByRole("button", {name: "Close link"}).click();
    await expect(page.getByText("No public links")).toBeVisible();
    await expect(blocked.getByRole("listitem")).toHaveCount(1);

    await blocked.getByRole("button", {name: "Allow a public link for Launch"}).click();
    await expect(blocked.getByRole("status")).toHaveText(
      "Launch can have a public link again. The link stays closed until someone opens it.",
    );
    await expect(blocked.getByRole("heading", {name: "Blocked links"})).toBeFocused();
    await expect(blocked.getByRole("listitem")).toHaveCount(0);
  });

  test("an admin reads the reports of visitors, closes one page, and dismisses the other report", async () => {
    const {page, server} = fixture;
    const [bank, survey] = [await publish("Bank login"), await publish("Survey")];
    const reports = new Map([bank, survey].map(({artifact}, index) => [`report-${index}`, {
      artifactId: artifact.id,
      artifactName: artifact.name,
      createdAt: "2026-12-30T12:00:00.000Z",
      currentVersionId: artifact.currentVersionId,
      details: index === 0 ? "It asks for\nthe password of a bank." : "I do not like it.",
      id: `report-${index}`,
      projectId: artifact.projectId,
      reason: index === 0 ? "deception" : "other",
    }]));
    await serveWorkspaces(page, []);
    await page.route("**/api/v1/public-link-reports", (route) =>
      route.fulfill({json: {reports: [...reports.values()]}}));
    await page.route("**/api/v1/public-link-reports/*/dismiss", async (route) => {
      reports.delete(new URL(route.request().url()).pathname.split("/").at(-2) ?? "");
      await route.fulfill({status: 204});
    });
    await page.goto(`${server.baseUrl}/review/settings/public-links`);
    const list = page.getByRole("region", {name: "Reports"});
    const first = list.getByRole("listitem").filter({hasText: "Bank login"});
    await expect(first).toContainText("Deceives people");
    await expect(first).toContainText("the password of a bank.");
    await expect(first.getByRole("link", {name: "Review"}))
      .toHaveAttribute("href", new RegExp(`artifact=${bank.artifact.id}`, "u"));
    await expectNoViolations();

    await first.getByRole("button", {name: "Close link"}).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toContainText("Bank login");
    await dialog.getByRole("button", {name: "Close link"}).click();
    await expect(first).toHaveCount(0);
    await expect(page.getByRole("region", {name: "Blocked links"})).toContainText("Bank login");

    await list.getByRole("button", {name: "Dismiss"}).click();
    await expect(list.getByRole("listitem")).toHaveCount(0);
    await expect(list).toContainText("There are no more reports.");
    await expect(list.getByRole("heading", {name: "Reports"})).toBeFocused();
    await expect(page.getByRole("row").filter({hasText: "Survey"})).toBeVisible();
  });

  test("the viewer of the workspace service has a link that reports the page", async () => {
    const {page} = fixture;
    const pages = await PageDataFixture.start(fixture);
    const published = await pages.publish([
      htmlPage("index.html", "<h1>Field guide</h1>"),
    ], {
      data: {collections: {news: {read: "public", write: "manager"}}},
      version: 1,
    }, "public_link");
    const address = published.links.artifact;
    await page.goto(address);
    const link = page.getByRole("contentinfo").getByRole("link", {name: "Report this page"});
    await expect(page.frameLocator("body > iframe").getByRole("heading")).toHaveText("Field guide");
    await expect(link).toHaveCount(0);

    const reportUrl = `https://account.example.com/report?page=${encodeURIComponent(address)}`;
    await page.route("**/api/v1/public/artifacts/*", async (route) => {
      const response = await route.fetch();
      const answer = publicAnswerSchema.parse(await response.json());
      await route.fulfill({json: {...answer, reportUrl}, response});
    });
    await page.reload();
    await expect(link).toHaveAttribute("href", reportUrl);
    await expect(link).toHaveAttribute("target", "_blank");
    await expect(link).toBeInViewport({ratio: 1});
    await expect(page.frameLocator("body > iframe").getByRole("heading")).toHaveText("Field guide");
    await expectNoViolations();
  });
});
