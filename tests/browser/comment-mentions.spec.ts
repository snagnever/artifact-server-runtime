import {AxeBuilder} from "@axe-core/playwright";
import {expect, type Page, test} from "@playwright/test";
import {z} from "zod";

import {
  type BrowserFixture,
  signInMember,
  startBrowserFixture,
  stopBrowserFixture,
} from "./browser-fixture.js";
import type {PublishResponse} from "../support/publishing.js";
import {htmlPage, PageDataFixture} from "./page-data-fixture.js";

const claimSchema = z.object({
  claimed: z.object({
    dispatchId: z.string(),
    kind: z.literal("comment_mention"),
    message: z.string(),
  }).loose(),
}).loose();

const optionsOf = (page: Page) =>
  page.getByRole("listbox", {name: "People and agents"}).getByRole("option");
const panelOf = (page: Page) => page.getByRole("complementary", {name: "Artifact inspector"});
const mentionsButton = (page: Page) => page.getByRole("button", {name: /^Mentions of you/u});
const noViolations = async (page: Page, part: string) => {
  const {violations} = await new AxeBuilder({page}).include(part)
    .withTags(["wcag2a", "wcag2aa", "wcag22aa"]).analyze();
  expect(violations).toEqual([]);
};

test.describe("Mentions in comments", () => {
  let fixture: BrowserFixture;
  let pages: PageDataFixture;
  let report: PublishResponse;
  let ada: string;
  let ben: string;

  test.beforeEach(async ({browser}) => {
    fixture = await startBrowserFixture(browser);
    pages = await PageDataFixture.start(fixture);
    report = await pages.publish([htmlPage("index.html", "<title>Report</title><h1>Sales</h1>")]);
    const admit = async (name: string, email: string) => {
      const {memberId} = await pages.client.member(name, email);
      if (memberId === null) throw new Error("The member has no ID.");
      return memberId;
    };
    ada = await admit("Ada Lima", "ada@example.test");
    ben = await admit("Ben Costa", "ben@example.test");
    await signInMember(fixture, ada);
  });

  test.afterEach(() => stopBrowserFixture(fixture));

  const openComments = async () => {
    const {page, server} = fixture;
    const {artifact} = report;
    await page.goto(`${server.baseUrl}/review?project=${artifact.projectId}&artifact=${artifact.id}`);
    if (await panelOf(page).count() === 0) {
      await page.getByRole("button", {name: /^Open inspector/u}).click();
    }
    await panelOf(page).getByRole("button", {name: "Add a comment"}).click();
    const field = page.getByRole("textbox", {name: "Add a comment"});
    await expect(field).toBeFocused();
    return field;
  };

  test("CMT-024-B: @ lists the agents, a comment that mentions @claude shows that it waits, and then which agent got it", async () => {
    const {installation, page} = fixture;
    const field = await openComments();
    await field.pressSequentially("Check the total, @cl");
    await expect(optionsOf(page)).toHaveText([/^@claude\s*Not connected now$/u]);
    await expect(field).toHaveAttribute("aria-activedescendant", /agent:claude$/u);
    await noViolations(page, ".as-mention-list");
    await field.press("Enter");
    await expect(field).toHaveValue("Check the total, @claude ");
    await expect(optionsOf(page)).toHaveCount(0);
    await expect(page.getByText("No connected agent answers to @claude now. The comment waits for up to 7 days."))
      .toBeVisible();
    await field.pressSequentially("please.");
    await field.press("Control+Enter");

    const comment = panelOf(page).getByRole("article").filter({hasText: "Check the total"});
    const agents = comment.getByRole("list", {name: "Mentioned agents"});
    await expect(comment.locator(".as-mention")).toHaveText("@claude");
    await expect(agents).toHaveText("Waiting for an agent that answers to @claude.");
    await noViolations(page, ".as-comment-list");

    // The service key is of another agent, which did not run when Ada wrote.
    const agent = {id: "administrator-key", memberId: null, token: installation.apiToken};
    const inbox = async (input: Parameters<typeof pages.client.mcp>[2]) => {
      const {isError, structured} = await pages.client.mcp(agent, "dispatch_inbox", input);
      expect(isError, JSON.stringify(structured)).toBe(false);
      return structured;
    };
    const {claimed} = claimSchema.parse(
      await inbox({agentName: "Claude", operation: "claim"}),
    );
    expect(claimed.message).toContain("Check the total, @claude please.");
    await expect(agents).toHaveText("Claude is getting this comment.");
    await inbox({dispatchId: claimed.dispatchId, operation: "delivered"});
    await expect(agents).toHaveText("Claude got this comment.");
  });

  test("CMT-025-B: a person mentions a member with the keyboard, and the member opens the comment from the list of mentions", async () => {
    const {page, server} = fixture;
    const field = await openComments();
    await field.pressSequentially("@");
    await expect(optionsOf(page).first()).toHaveText(/^@agent/u);
    await expect(optionsOf(page).filter({hasText: "Ada Lima"})).toHaveCount(0);
    await field.press("Escape");
    await expect(optionsOf(page)).toHaveCount(0);
    await expect(field).toBeFocused();
    await field.fill("");
    await field.pressSequentially("Is this right, @be");
    await expect(optionsOf(page)).toHaveText([/^Ben Costa\s*ben@example\.test$/u]);
    await field.press("Tab");
    await expect(field).toHaveValue("Is this right, @Ben Costa ");
    await expect(field).toBeFocused();
    await expect(page.getByText("Mentions @Ben Costa.")).toBeVisible();
    await page.getByRole("button", {name: "Post comment"}).click();
    const comment = panelOf(page).getByRole("article").filter({hasText: "Is this right"});
    await expect(comment.locator(".as-mention")).toHaveText("@Ben Costa");

    // A name that the person writes without the list is also a mention.
    await comment.getByRole("button", {exact: true, name: "Reply"}).click();
    const reply = comment.getByRole("textbox", {exact: true, name: "Reply"});
    await reply.fill("@ben costa, I mean the total. Not ada@ben.");
    await reply.press("Control+Enter");
    await expect(comment.locator(".as-comment-replies .as-mention")).toHaveText("@ben costa");

    await signInMember(fixture, ben);
    await page.goto(`${server.baseUrl}/review?project=${report.artifact.projectId}`);
    await expect(mentionsButton(page)).toHaveAccessibleName("Mentions of you, 2 unread");
    await mentionsButton(page).click();
    const list = page.getByRole("dialog", {name: "Mentions of you"});
    await expect(list.getByRole("listitem")).toHaveText([/I mean the total/u, /Is this right/u]);
    await noViolations(page, ".as-own-mentions");
    await list.getByRole("button", {name: /Is this right/u}).click();
    await expect(comment).toHaveAttribute("aria-current", "true");
    await expect(comment.locator(".as-mention[data-own=true]")).toHaveCount(2);
    await expect(page.getByRole("heading", {level: 1, name: report.artifact.name})).toBeVisible();

    await expect(mentionsButton(page)).toHaveAccessibleName("Mentions of you, 1 unread");
    await mentionsButton(page).click();
    await list.getByRole("button", {name: "Mark all as read"}).click();
    await expect(mentionsButton(page)).toHaveAccessibleName("Mentions of you");
  });
});
