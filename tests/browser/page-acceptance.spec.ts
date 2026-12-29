import {expect, type Page, test} from "@playwright/test";
import {z} from "zod";

import {type BrowserFixture, startBrowserFixture, stopBrowserFixture} from "./browser-fixture.js";
import {htmlPage, PageDataFixture} from "./page-data-fixture.js";

const declaration = {
  capabilities: {comments: {}, downloads: {}, questions: {}},
  version: 2,
};

const family = "👨‍👩‍👧";
/** The text has a soft hyphen, a tag character, and an emoji with joiners. */
const question = `Is this cor\u00ADrect?\u{E0041} ${family}`;

const actionPage = htmlPage("index.html", `
  <head><title>Actions</title><script src="/.artifactserver/runtime.js"></script></head>
  <h1>Actions</h1><p id="result"></p>
  <script>
    const {agent, comments, downloads} = window.artifactServer;
    const actions = {
      Ask: () => agent.ask({text: ${JSON.stringify(question)}}),
      Propose: () => comments.propose({body: ${JSON.stringify(question)}}),
      Save: () => downloads.save({content: "text", mediaType: "text/plain", name: "a.txt"}),
    };
    for (const [name, act] of Object.entries(actions)) {
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = name;
      button.addEventListener("click", async () => {
        const answer = await act().catch(({code}) => code);
        document.getElementById("result").textContent = name + " " + JSON.stringify(answer);
      });
      document.body.append(button);
    }
  </script>`);

const inboxSchema = z.object({
  claimed: z.object({message: z.string(), text: z.string()}).loose(),
}).loose();

/** The settling time of the application, less the time of a few frames. */
const minimumWait = 750;

/** How long a person can hold the button of a mouse down in one click. */
const heldMilliseconds = 150;

/**
 * Click a button and press the key of the comment field in each frame, from
 * the first one that has the button to the first one in which it works. Returns
 * the time between them, which does not depend on the speed of the test. With
 * `mover`, that button first moves the other one, which must stop to work.
 */
function insist(page: Page, name: string, mover: string | null = null): Promise<number> {
  return page.evaluate(([label, moving]) => new Promise<number>((resolve) => {
    const buttons = document.getElementsByTagName("button");
    const find = (text: string | null) =>
      [...buttons].find(({textContent}) => textContent === text);
    let start: number | null = null;
    let stopped = moving === null;
    find(moving)?.click();
    const insistOnce = (): void => {
      const button = find(label);
      if (button !== undefined) {
        start ??= performance.now();
        stopped ||= button.disabled;
        if (stopped && !button.disabled) {
          resolve(performance.now() - start);
          return;
        }
        if (stopped) button.click();
        document.querySelector(".as-page-data textarea")?.dispatchEvent(
          new KeyboardEvent("keydown", {bubbles: true, ctrlKey: true, key: "Enter"}),
        );
      }
      requestAnimationFrame(insistOnce);
    };
    insistOnce();
  }), [name, mover] as const);
}

test.describe("Acceptance of what a page asks for", () => {
  let fixture: BrowserFixture;
  let pages: PageDataFixture;

  test.beforeEach(async ({browser}) => {
    fixture = await startBrowserFixture(browser);
    pages = await PageDataFixture.start(fixture);
  });

  test.afterEach(() => stopBrowserFixture(fixture));

  test("RTM-038-B: a question works after it stays in its place, and the agent gets the text that the person read", async () => {
    const {page} = fixture;
    const {actor} = await pages.signIn("Ana", "ana@example.test");
    const agent = await pages.client.issueKey(actor.id, "Agent of Ana");
    await pages.client.mcp(agent, "dispatch_inbox", {agentName: "Helper", operation: "list"});
    const preview = await pages.open(await pages.publish([actionPage], declaration));
    const confirmation = page.getByRole("region", {name: "Confirmation"});

    await preview.getByRole("button", {name: "Ask"}).click();
    await page.getByRole("region", {name: "Data request"})
      .getByRole("button", {exact: true, name: "Allow"}).click();
    await expect(confirmation.locator("pre"))
      .toHaveText(`Is this cor\\u{ad}rect?\\u{e0041} ${family}`);
    await confirmation.getByRole("button", {name: "Send question"}).click();
    await expect(confirmation).toHaveCount(0);
    const {claimed} = inboxSchema.parse(
      (await pages.client.mcp(agent, "dispatch_inbox", {operation: "claim"})).structured,
    );
    expect(claimed.text).toBe(`Is this correct? ${family}`);
    expect(claimed.message.endsWith(`\n${claimed.text}`)).toBe(true);
  });

  test("RTM-038-F: a click or a key directly after a question appears or moves accepts nothing", async () => {
    const {page} = fixture;
    await pages.signIn("Ana", "ana@example.test");
    const preview = await pages.open(await pages.publish([actionPage], declaration));
    const act = (name: string) => preview.getByRole("button", {name}).click();
    const result = preview.locator("#result");
    const request = page.getByRole("region", {name: "Data request"});
    const allow = request.getByRole("button", {exact: true, name: "Allow"});
    const confirmation = page.getByRole("region", {name: "Confirmation"});

    let wait = insist(page, "Allow");
    await act("Save");
    expect(await wait).toBeGreaterThan(minimumWait);
    await expect(allow).toBeEnabled();
    expect(await insist(page, "Allow", "See details")).toBeGreaterThan(minimumWait);
    wait = insist(page, "Save file");
    await allow.click();
    expect(await wait).toBeGreaterThan(minimumWait);
    await expect(result).toBeEmpty();
    await confirmation.getByRole("button", {name: "Don’t save"}).click();
    await expect(result).toHaveText('Save "declined"');

    wait = insist(page, "Post comment");
    await act("Propose");
    expect(await wait).toBeGreaterThan(minimumWait);
    const field = confirmation.getByLabel("Comment");
    const post = confirmation.getByRole("button", {name: "Post comment"});
    // The person can see each character of the text that becomes a comment.
    await expect(field).toHaveValue(`Is this correct? ${family}`);
    await field.dispatchEvent("keydown", {
      bubbles: true, cancelable: true, ctrlKey: true, key: "Enter", repeat: true,
    });
    await expect(post).toBeEnabled();
    await expect(result).toHaveText('Save "declined"');
    await field.press("Control+Enter");
    await expect(result).toHaveText('Propose {"stored":true}');
  });

  test("RTM-038-B: a click accepts also when the person holds the button down for some time", async () => {
    const {page} = fixture;
    await pages.signIn("Ana", "ana@example.test");
    const preview = await pages.open(await pages.publish([actionPage], declaration));
    const request = page.getByRole("region", {name: "Data request"});
    const allow = request.getByRole("button", {exact: true, name: "Allow"});

    await preview.getByRole("button", {name: "Save"}).click();
    // The button becomes smaller while the person holds it down.
    await allow.click({delay: heldMilliseconds});
    await expect(request).toHaveCount(0);
    await page.getByRole("region", {name: "Confirmation"})
      .getByRole("button", {name: "Save file"}).click({delay: heldMilliseconds});
    await expect(preview.locator("#result")).toHaveText('Save {"name":"a.txt","size":4}');
  });
});
