import {readFile} from "node:fs/promises";

import {type Browser, type BrowserContext, expect, type Page, test} from "@playwright/test";

import type {PublishResponse} from "../support/publishing.js";
import type {RequestBody} from "../support/restricted-access.js";
import {
  type BrowserFixture,
  startBrowserFixture,
  stopBrowserFixture,
} from "./browser-fixture.js";
import {PageDataFixture, previewOf} from "./page-data-fixture.js";

const exampleRoot = new URL("../../skills/artifact-server/assets/poll/", import.meta.url);

/** Accept the data request of Review and vote in the preview. */
async function allowAndVote(page: Page, option: string): Promise<void> {
  await page.getByRole("button", {exact: true, name: "Allow"}).click();
  await previewOf(page).getByRole("button", {name: `Vote for ${option}`}).click();
  await expect(previewOf(page).getByRole("status")).toHaveText(`Your vote: ${option}.`);
}

test.describe("The poll example of the skill", () => {
  let fixture: BrowserFixture;
  let pages: PageDataFixture;
  let declaration: RequestBody;
  let index: Uint8Array;

  test.beforeEach(async ({browser}) => {
    fixture = await startBrowserFixture(browser);
    pages = await PageDataFixture.start(fixture);
    declaration = JSON.parse(await readFile(new URL("declaration.json", exampleRoot), "utf8"));
    index = await readFile(new URL("index.html", exampleRoot));
  });

  test.afterEach(() => stopBrowserFixture(fixture));

  const publish = (
    access: "account_required" | "public_link" = "account_required",
  ): Promise<PublishResponse> => pages.publish(
    [{bytes: index, mediaType: "text/html; charset=utf-8", path: "index.html"}],
    declaration,
    access,
  );

  const openAsSecondPerson = async (
    browser: Browser,
    published: PublishResponse,
  ): Promise<{readonly context: BrowserContext; readonly page: Page}> => {
    const context = await browser.newContext();
    const page = await context.newPage();
    await pages.signIn("Ben Ortiz", "ben@example.test", context);
    await page.goto(published.links.review);
    return {context, page};
  };

  test("RTM-006: each person has one vote in the poll example, and a changed vote moves", async ({browser}) => {
    const {page} = fixture;
    const published = await publish();
    await pages.signIn("Ada Lovelace", "ada@example.test");
    const preview = await pages.open(published);
    await allowAndVote(page, "Pizza");
    const ben = await openAsSecondPerson(browser, published);
    await allowAndVote(ben.page, "Pizza");
    await expect(previewOf(ben.page).locator(".count")).toHaveText(["2 votes", "0 votes", "0 votes"]);

    await previewOf(ben.page).getByRole("button", {name: "Vote for Sushi"}).click();
    await expect(previewOf(ben.page).locator(".count")).toHaveText(["1 vote", "1 vote", "0 votes"]);
    // The first person sees the vote of the second one without a reload.
    await expect(preview.locator(".count"))
      .toHaveText(["1 vote", "1 vote", "0 votes"], {timeout: 15_000});
    expect(await pages.documents(published, "votes")).toHaveLength(2);
    await ben.context.close();
  });

  test("RTM-007: a person without an account sees the totals of the poll example and no vote control", async ({browser}) => {
    declaration = {
      data: {collections: {votes: {read: "public", write: "author"}}},
      version: 1,
    };
    const published = await publish("public_link");
    const ben = await openAsSecondPerson(browser, published);
    await allowAndVote(ben.page, "Salad");
    await ben.context.close();

    await fixture.page.goto(published.links.artifact);
    const poll = fixture.page.frameLocator("body > iframe");
    await expect(poll.locator(".count")).toHaveText(["0 votes", "0 votes", "1 vote"]);
    await expect(poll.getByRole("button")).toHaveCount(0);
    await expect(poll.getByRole("status")).toHaveText("Sign in and open Review to vote.");
  });
});
