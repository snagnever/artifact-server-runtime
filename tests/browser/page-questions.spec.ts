import {expect, type FrameLocator, type Locator, type Page, test} from "@playwright/test";
import {z} from "zod";

import type {KeyActor, RequestBody} from "../support/restricted-access.js";
import {
  type BrowserFixture,
  startBrowserFixture,
  stopBrowserFixture,
} from "./browser-fixture.js";
import {htmlPage, PageDataFixture, previewOf} from "./page-data-fixture.js";

const declaration = {capabilities: {questions: {}}, version: 2};

const scoreSchema = {
  additionalProperties: false,
  properties: {score: {maximum: 10, minimum: 0, type: "integer"}},
  required: ["score"],
  type: "object",
};

/** Ask questions, and show the answer and the stored questions. */
const quiz = htmlPage("index.html", `
  <head><title>Quiz</title><script src="/.artifactserver/runtime.js"></script></head>
  <h1>Quiz</h1><p id="result"></p><ul id="questions"></ul>
  <script>
    const {agent} = window.artifactServer;
    const result = document.getElementById("result");
    const list = async () => {
      const items = (await agent.questions()).map(({answer, state, text}) => {
        const item = document.createElement("li");
        item.textContent = [text, state, answer?.text ?? "no answer"].join(" | ");
        return item;
      });
      document.getElementById("questions").replaceChildren(...items);
      return "listed";
    };
    let controller = new AbortController();
    const ask = async (question) => {
      controller = new AbortController();
      const {id, text, value} = await agent.ask(question, {signal: controller.signal});
      return [id.startsWith("dsp_"), text, value];
    };
    const actions = {
      Cancel: async () => { controller.abort(); return "canceled"; },
      List: list,
      Large: () => ask({text: "x".repeat(17000)}),
      Pattern: () => ask({schema: {pattern: "(a+)+"}, text: "Slow?"}),
      Score: () => ask({schema: ${JSON.stringify(scoreSchema)}, text: "Score this page from 0 to 10."}),
      Text: () => ask({text: "What is missing here?\\nOne sentence."}),
    };
    for (const [name, act] of Object.entries(actions)) {
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = name;
      button.addEventListener("click", async () => {
        const answer = await act().catch(({code, name}) => code ?? name);
        result.textContent = name + " " + JSON.stringify(answer);
      });
      document.body.append(button);
    }
    list().catch(() => {});
  </script>`);

const inboxSchema = z.object({
  claimed: z.object({dispatchId: z.string(), kind: z.string(), text: z.string()}).loose()
    .nullable(),
}).loose();

test.describe("Questions of a page to an agent", () => {
  let fixture: BrowserFixture;
  let pages: PageDataFixture;
  let page: Page;
  let preview: FrameLocator;
  let result: Locator;
  let confirmation: Locator;
  /** The agent of Ana. */
  let agent: KeyActor;

  test.beforeEach(async ({browser}) => {
    fixture = await startBrowserFixture(browser);
    page = fixture.page;
    pages = await PageDataFixture.start(fixture);
    const {actor} = await pages.signIn("Ana", "ana@example.test");
    agent = await pages.client.issueKey(actor.id, "Agent of Ana");
    preview = await pages.open(await pages.publish([quiz], declaration));
    result = preview.locator("#result");
    confirmation = page.getByRole("region", {name: "Confirmation"});
    const request = page.getByRole("region", {name: "Data request"});
    await request.getByRole("button", {name: "See details"}).click();
    await expect(request).toContainText("Questions to your agent");
    await request.getByRole("button", {exact: true, name: "Allow"}).click();
  });

  test.afterEach(() => stopBrowserFixture(fixture));

  const act = (name: string) =>
    preview.getByRole("button", {exact: true, name}).click();
  const inbox = (toolArguments: RequestBody, actor = agent) =>
    pages.client.mcp(actor, "dispatch_inbox", toolArguments);
  const claim = async () => {
    const {claimed} = inboxSchema.parse((await inbox({operation: "claim"})).structured);
    if (claimed === null) throw new Error("The mailbox is empty.");
    return claimed;
  };

  test("RTM-022-B: an agent takes a confirmed question from its mailbox and answers it, and the page shows the text or the JSON value, also after the page opens again", async () => {
    await inbox({agentName: "Helper", operation: "list"});
    await act("Text");
    await expect(confirmation).toContainText("What is missing here?");
    await expect(confirmation.getByRole("combobox", {name: "Agent"})).toContainText("Helper");
    await expect(confirmation).toContainText("Read my Artifact Server inbox.");
    expect(inboxSchema.parse((await inbox({operation: "claim"})).structured).claimed).toBeNull();
    await confirmation.getByRole("button", {name: "Send question"}).click();
    await expect(confirmation).toHaveCount(0);
    const first = await claim();
    expect(first).toMatchObject({
      kind: "page_question",
      text: "What is missing here?\nOne sentence.",
    });
    await inbox({dispatchId: first.dispatchId, operation: "answer", text: "The <b>price</b>."});
    await expect(result).toHaveText('Text [true,"The <b>price</b>.",null]');

    await act("Score");
    await confirmation.getByText("The page requires a form for the answer").click();
    await expect(confirmation).toContainText('"maximum": 10');
    await confirmation.getByRole("button", {name: "Send question"}).click();
    await expect(confirmation).toHaveCount(0);
    const second = await claim();
    const wrong = await inbox({
      dispatchId: second.dispatchId,
      operation: "answer",
      text: '{"score": 11}',
    });
    expect(wrong.isError).toBe(true);
    // The page closes before the answer arrives, and shows it when it opens again.
    await page.goto("about:blank");
    await inbox({dispatchId: second.dispatchId, operation: "answer", text: '{"score": 7}'});
    await page.goBack();
    await expect(preview.getByRole("listitem")).toHaveText([
      /^What is missing here\?.*\| answered \| The <b>price<\/b>\.$/su,
      'Score this page from 0 to 10. | answered | {"score": 7}',
    ]);
  });

  test("RTM-022-F: without an agent, with the agent of another person, after a refusal, and after a cancellation the page gets a clear code, and another member cannot read the question", async ({browser}) => {
    const stranger = await pages.client.member("Bruno", "bruno@example.test");
    await inbox({agentName: "Agent of Bruno", operation: "list"}, stranger);
    await act("Text");
    await expect(confirmation).toContainText("No agent of yours is connected.");
    await expect(confirmation).not.toContainText("Agent of Bruno");
    await inbox({agentName: "Helper", operation: "list"});
    await confirmation.getByRole("button", {name: "Look again"}).click();
    await expect(confirmation.getByRole("combobox", {name: "Agent"})).toContainText("Helper");
    await confirmation.getByRole("button", {name: "Don’t send"}).click();
    await expect(result).toHaveText('Text "declined"');
    await act("Large");
    await expect(result).toHaveText('Large "invalid_request"');
    await act("Pattern");
    await expect(result).toHaveText('Pattern "invalid_request"');
    await expect(confirmation).toHaveCount(0);
    expect(inboxSchema.parse((await inbox({operation: "claim"})).structured).claimed).toBeNull();

    await act("Text");
    await confirmation.getByRole("button", {name: "Send question"}).click();
    await expect(confirmation).toHaveCount(0);
    const {dispatchId} = await claim();
    const answer = {dispatchId, operation: "answer", text: "Nothing"};
    expect((await inbox(answer, stranger)).isError).toBe(true);
    await act("Cancel");
    await expect(async () => {
      await act("List");
      await expect(preview.getByRole("listitem")).toContainText("canceled", {timeout: 500});
    }).toPass();
    expect((await inbox(answer)).isError).toBe(true);

    const context = await browser.newContext();
    try {
      await pages.signIn("Clara", "clara@example.test", context);
      const otherPage = await context.newPage();
      await otherPage.goto(page.url());
      await otherPage.getByRole("button", {exact: true, name: "Allow"}).click();
      const other = previewOf(otherPage);
      await expect(otherPage.getByRole("region", {name: "Data request"})).toHaveCount(0);
      await other.getByRole("button", {exact: true, name: "List"}).click();
      await expect(other.locator("#result")).toHaveText('List "listed"');
      await expect(other.getByRole("listitem")).toHaveCount(0);
    } finally {
      await context.close();
    }
  });
});
