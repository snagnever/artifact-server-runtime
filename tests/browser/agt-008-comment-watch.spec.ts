import {expect, test} from "@playwright/test";
import {z} from "zod";

import {
  type BrowserFixture,
  startBrowserFixture,
  stopBrowserFixture,
} from "./browser-fixture.js";
import {htmlPage, PageDataFixture} from "./page-data-fixture.js";

const claimSchema = z.object({
  claimed: z.object({
    comments: z.array(z.object({
      replyId: z.string().nullable(),
      threadId: z.string(),
    }).loose()),
    dispatchId: z.string(),
    kind: z.literal("comment_notice"),
  }).loose(),
}).loose();
const threadSchema = z.object({
  replies: z.array(z.object({body: z.string()}).loose()),
  thread: z.object({body: z.string()}).loose(),
}).loose();

let fixture: BrowserFixture;

test.beforeEach(async ({browser}) => {
  fixture = await startBrowserFixture(browser);
});

test.afterEach(async () => stopBrowserFixture(fixture));

test("AGT-008: an agent that watches an artifact learns about a comment and a reply that a person writes in Review", async () => {
  const pages = await PageDataFixture.start(fixture);
  const {artifact, version} = await pages.publish([
    htmlPage("index.html", "<title>Report</title><h1>Sales of October</h1>"),
  ]);
  const agent = {
    id: "administrator-key",
    memberId: null,
    token: fixture.installation.apiToken,
  };
  const call = async (tool: string, input: Parameters<typeof pages.client.mcp>[2]) => {
    const {isError, structured} = await pages.client.mcp(agent, tool, input);
    expect(isError, JSON.stringify(structured)).toBe(false);
    return structured;
  };
  const claim = async () =>
    claimSchema.parse(await call("dispatch_inbox", {operation: "claim"})).claimed;
  const deliver = (dispatchId: string) =>
    call("dispatch_inbox", {dispatchId, operation: "delivered"});
  await call("artifact_watch", {artifactId: artifact.id});

  const {page} = fixture;
  await page.goto(
    `${fixture.server.baseUrl}/review?project=${artifact.projectId}&artifact=${artifact.id}&version=${version.id}&mode=annotate`,
  );
  await page.frameLocator(".as-artifact-frame").frameLocator("iframe")
    .getByRole("heading", {name: "Sales of October"}).click();
  await page.getByRole("textbox", {name: "Comment on selection"})
    .fill("Add the year to the title.");
  await page.getByRole("button", {name: "Post comment"}).click();
  const conversation = page.getByRole("article")
    .filter({hasText: "Add the year to the title."});
  await expect(conversation).toBeVisible();

  const first = await claim();
  expect(first.comments).toMatchObject([{replyId: null}]);
  const threadId = first.comments[0]?.threadId ?? "";
  const read = {artifactId: artifact.id, threadId};
  expect(threadSchema.parse(await call("comment_get", read)).thread.body)
    .toBe("Add the year to the title.");
  await deliver(first.dispatchId);
  await call("comment_reply", {
    ...read,
    body: "Is it 2026?",
    idempotencyKey: crypto.randomUUID(),
  });

  // The thread stays open for the person, who answers the agent.
  await page.reload();
  await page.getByRole("tab", {name: /Comments/u}).click();
  await expect(conversation.getByText("Is it 2026?")).toBeVisible();
  await conversation.getByRole("button", {exact: true, name: "Reply"}).click();
  await conversation.getByRole("textbox", {exact: true, name: "Reply"}).fill("Yes, 2026.");
  await conversation.getByRole("button", {name: "Post reply"}).click();
  await expect(conversation.getByText("Yes, 2026.")).toBeVisible();

  const second = await claim();
  expect(second.comments).toHaveLength(1);
  expect(second.comments[0]?.threadId).toBe(threadId);
  expect(second.comments[0]?.replyId).not.toBeNull();
  expect(threadSchema.parse(await call("comment_get", read)).replies.at(-1)?.body)
    .toBe("Yes, 2026.");
  await deliver(second.dispatchId);
});
