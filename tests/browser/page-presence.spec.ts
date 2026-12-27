import path from "node:path";
import {DatabaseSync} from "node:sqlite";

import {expect, type FrameLocator, type Page, test} from "@playwright/test";
import {z} from "zod";

import {MutableClock} from "../support/agent-dispatch.js";
import type {RequestBody} from "../support/restricted-access.js";
import {startTestServer} from "../support/runtime-harness.js";
import {
  type BrowserFixture,
  startBrowserFixture,
  stopBrowserFixture,
} from "./browser-fixture.js";
import {htmlPage, PageDataFixture, previewOf} from "./page-data-fixture.js";

const declaration = {
  capabilities: {presence: {topics: ["wave"]}, profile: {}},
  version: 2,
};

/** Show the people with their tools, and each event of the topic `wave`. */
const board = htmlPage("index.html", `
  <head><title>Together</title><script src="/.artifactserver/runtime.js"></script></head>
  <h1>Together</h1>
  <p id="people">nobody</p><ul id="waves"></ul><p id="result"></p><p id="ended"></p>
  <button type="button" id="pen">Take the pen</button>
  <button type="button" id="wave">Wave</button>
  <button type="button" id="many">Wave 61 times</button>
  <button type="button" id="other">Other topic</button>
  <button type="button" id="large">Large state</button>
  <button type="button" id="stop">Stop</button>
  <button type="button" id="ask">Ask an agent</button>
  <script>
    const {agent, events, presence} = window.artifactServer;
    const show = (id, text) => { document.getElementById(id).textContent = text; };
    const ended = ({code}) => show("ended", "Ended: " + code);
    const stop = presence.watch((people) => {
      show("people", people.map(({name, state}) =>
        name + (state.tool ? " with " + state.tool : "")).toSorted().join(", "));
    }, ended);
    events.on("wave", (value, {visitorId}) => {
      const item = document.createElement("li");
      item.textContent = value.text + (visitorId.startsWith("vis_") ? "" : " without a visitor");
      document.getElementById("waves").append(item);
    }, ended);
    const answer = async (call) => {
      const text = await call().then(() => "done", ({code}) => code);
      show("result", text);
    };
    const actions = {
      ask: () => answer(async () => {
        const result = await agent.send({text: "Make the title blue.\\nThen publish it."});
        if (JSON.stringify(result) !== '{"sent":true}') throw {code: "unexpected"};
      }),
      large: () => answer(() => presence.set({text: "x".repeat(1024)})),
      many: () => answer(async () => {
        const calls = Array.from({length: 61}, (_, index) =>
          events.send("wave", {text: "wave " + index}).then(() => null, ({code}) => code));
        const codes = (await Promise.all(calls)).filter((code) => code !== null);
        if (codes.length > 0) throw {code: codes.length + " " + codes[0]};
      }),
      other: () => {
        events.on("other", () => {}, ({code}) => show("ended", "Other: " + code));
        return answer(() => events.send("other", 1));
      },
      pen: () => answer(() => presence.set({tool: "pen"})),
      stop,
      wave: () => answer(() => events.send("wave", {text: "Hello"})),
    };
    for (const [id, act] of Object.entries(actions)) {
      document.getElementById(id).addEventListener("click", act);
    }
  </script>`);

const inboxSchema = z.object({
  claimed: z.json().nullable(),
  inbox: z.array(z.json()).nullable(),
}).loose();
const runtimeSchema = z.object({declarationHash: z.string()}).loose();

const allow = (page: Page) =>
  page.getByRole("region", {name: "Data request"})
    .getByRole("button", {exact: true, name: "Allow"}).click();
const act = (preview: FrameLocator, name: string) =>
  preview.getByRole("button", {exact: true, name}).click();

test.describe("Presence and events of a page", () => {
  let clock: MutableClock;
  let fixture: BrowserFixture;
  let pages: PageDataFixture;

  test.beforeEach(async ({browser}) => {
    clock = new MutableClock();
    fixture = await startBrowserFixture(browser, {clock});
    pages = await PageDataFixture.start(fixture);
  });

  test.afterEach(() => stopBrowserFixture(fixture));

  /**
   * End the presence of each person whose page no longer renews it. An entry
   * ends after 30 seconds, and an open page renews its entry each 10 seconds.
   * The wait lets each open page renew, so only the other entries end.
   */
  const endOldPresence = async (): Promise<void> => {
    clock.advance(15_000);
    await fixture.page.waitForTimeout(11_000);
    clock.advance(16_000);
  };

  test("RTM-020-B: two browsers on two servers show each other with their states and exchange an event, and a message that the person confirms arrives in the mailbox of an agent", async ({browser}) => {
    const {installation, page} = fixture;
    await pages.signIn("Ana", "ana@example.test");
    const published = await pages.publish([board], {
      capabilities: {presence: {agent: true, topics: ["wave"]}, profile: {}},
      version: 2,
    });
    const ana = await pages.open(published);
    const request = page.getByRole("region", {name: "Data request"});
    await request.getByRole("button", {name: "See details"}).click();
    await expect(request)
      .toContainText("Other people who allowed this page can see that you have it open");
    await expect(request).toContainText("Messages to an agent");
    await allow(page);
    await expect(ana.locator("#people")).toHaveText("Ana");

    const secondServer = await startTestServer(installation, {clock});
    const context = await browser.newContext();
    try {
      await pages.signIn("Bruno", "bruno@example.test", context);
      const otherPage = await context.newPage();
      await otherPage.goto(
        `${secondServer.baseUrl}/review?project=${published.artifact.projectId}&artifact=${published.artifact.id}`,
      );
      const bruno = previewOf(otherPage);
      await allow(otherPage);
      await expect(bruno.locator("#people")).toHaveText("Ana, Bruno");
      await expect(ana.locator("#people")).toHaveText("Ana, Bruno");

      await act(ana, "Take the pen");
      await expect(bruno.locator("#people")).toHaveText("Ana with pen, Bruno");
      await act(bruno, "Wave");
      await expect(ana.getByRole("listitem")).toHaveText(["Hello"]);
      await act(ana, "Wave");
      await expect(bruno.getByRole("listitem")).toHaveText(["Hello"]);
      // The page that sent an event does not receive it.
      await expect(ana.getByRole("listitem")).toHaveCount(1);

      // The events continue after the page no longer watches the people.
      await act(ana, "Stop");
      await act(bruno, "Take the pen");
      await expect(bruno.locator("#people")).toHaveText("Ana with pen, Bruno with pen");
      await act(bruno, "Wave");
      await expect(ana.getByRole("listitem")).toHaveCount(2);
      await expect(ana.locator("#people")).toHaveText("Ana with pen, Bruno");

      await act(ana, "Ask an agent");
      await expect(ana.locator("#result")).toHaveText("unavailable");
      const robot = await pages.client.issueKey(null, "Robot");
      const inbox = async (toolArguments: RequestBody) =>
        inboxSchema.parse(
          (await pages.client.mcp(robot, "dispatch_inbox", toolArguments)).structured,
        );
      await inbox({agentName: "Robot", operation: "list"});
      const question = page.getByRole("region", {name: "Confirmation"});
      await act(ana, "Ask an agent");
      await expect(question).toContainText("Make the title blue.");
      await question.getByRole("button", {name: "Don’t send"}).click();
      await expect(ana.locator("#result")).toHaveText("declined");
      await act(ana, "Ask an agent");
      await expect(question.getByRole("combobox", {name: "Agent"})).toContainText("Robot");
      expect((await inbox({operation: "list"})).inbox).toEqual([]);
      await question.getByRole("button", {name: "Send message"}).click();
      await expect(ana.locator("#result")).toHaveText("done");
      expect((await inbox({operation: "claim"})).claimed).toMatchObject({
        artifactId: published.artifact.id,
        kind: "page_message",
        senderDisplayName: "Ana",
        text: "Make the title blue.\nThen publish it.",
      });
    } finally {
      await context.close();
      await secondServer.stop();
    }
  });

  test("RTM-020-F: an undeclared topic, a large state, and an excess of events are refused, and a person who loses the access disappears, also from the database, and receives no event", async ({browser}) => {
    const {installation, page, server} = fixture;
    await pages.signIn("Ana", "ana@example.test");
    const published = await pages.publish([board], declaration);
    const ana = await pages.open(published);
    await allow(page);
    await expect(ana.locator("#people")).toHaveText("Ana");
    await act(ana, "Other topic");
    await expect(ana.locator("#result")).toHaveText("not_declared");
    await expect(ana.locator("#ended")).toHaveText("Other: not_declared");
    await act(ana, "Large state");
    await expect(ana.locator("#result")).toHaveText("invalid_request");

    const context = await browser.newContext();
    try {
      const bruno = await pages.signIn("Bruno", "bruno@example.test", context);
      const otherPage = await context.newPage();
      const review = `/review?project=${published.artifact.projectId}&artifact=${published.artifact.id}`;
      await otherPage.goto(`${server.baseUrl}${review}`);
      const other = previewOf(otherPage);
      await allow(otherPage);
      await expect(ana.locator("#people")).toHaveText("Ana, Bruno");

      const root = `/api/v1/artifacts/${published.artifact.id}`;
      const {declarationHash} = runtimeSchema.parse(
        await (await pages.client.api(pages.client.administrator, "GET", `${root}/runtime`)).json(),
      );
      const refused = await pages.client.api(bruno.actor, "PUT", `${root}/runtime/consent`, {
        declarationHash,
        granted: false,
      });
      expect(refused.status).toBe(200);
      await act(ana, "Wave 61 times");
      await expect(ana.locator("#result")).toHaveText("1 rate_limited");
      await expect(other.locator("#ended")).toHaveText("Ended: consent_required");
      await expect(other.getByRole("listitem")).toHaveCount(0);
      await endOldPresence();
      await expect(ana.locator("#people")).toHaveText("Ana");
      expect(storedPeople(installation.dataDirectory)).toBe(1);
    } finally {
      await context.close();
    }
  });

  test("RTM-020: a second tab keeps the state of the person, and a hidden tab ends the presence until it is visible again", async ({browser}) => {
    const {context, page, server} = fixture;
    // Chromium without a window never hides a tab, so the test sets the state.
    await page.addInitScript(() => {
      let hidden = false;
      Object.defineProperty(document, "hidden", {get: () => hidden});
      window.addEventListener("test-visibility", () => {
        hidden = !hidden;
        document.dispatchEvent(new Event("visibilitychange"));
      });
    });
    const toggle = () =>
      page.evaluate(() => window.dispatchEvent(new Event("test-visibility")));
    await pages.signIn("Ana", "ana@example.test");
    const published = await pages.publish([board], declaration);
    const review =
      `${server.baseUrl}/review?project=${published.artifact.projectId}&artifact=${published.artifact.id}`;
    const ana = await pages.open(published);
    await allow(page);
    await act(ana, "Take the pen");

    const secondTab = await context.newPage();
    await secondTab.goto(review);
    await expect(previewOf(secondTab).locator("#people")).toHaveText("Ana with pen");
    await secondTab.close();

    const otherContext = await browser.newContext();
    try {
      await pages.signIn("Bruno", "bruno@example.test", otherContext);
      const otherPage = await otherContext.newPage();
      await otherPage.goto(review);
      const bruno = previewOf(otherPage);
      await allow(otherPage);
      await expect(bruno.locator("#people")).toHaveText("Ana with pen, Bruno");
      await toggle();
      await endOldPresence();
      await expect(bruno.locator("#people")).toHaveText("Bruno");
      await toggle();
      await expect(bruno.locator("#people")).toHaveText("Ana with pen, Bruno");
    } finally {
      await otherContext.close();
    }
  });
});

function storedPeople(dataDirectory: string): number {
  const database = new DatabaseSync(path.join(dataDirectory, "artifact-server.db"));
  try {
    return database.prepare("SELECT principal_id FROM artifact_presence").all().length;
  } finally {
    database.close();
  }
}
