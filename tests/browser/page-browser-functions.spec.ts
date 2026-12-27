import {expect, type FrameLocator, type Page, test} from "@playwright/test";

import {
  type BrowserFixture,
  localLogin,
  startBrowserFixture,
  stopBrowserFixture,
} from "./browser-fixture.js";
import {htmlPage, previewOf} from "./page-data-fixture.js";
import {publishFiles} from "./review-files-fixture.js";

/** A page in the usual style of an agent that knows no rule of this server. */
const habitPage = `
  <title>Habits</title>
  <script>
    // The first line of many pages.
    const theme = localStorage.getItem("theme") || "light";
    localStorage.setItem("theme", "dark");
    localStorage.count = 2;
    sessionStorage.setItem("step", "1");
  </script>
  <h1>Habits</h1>
  <div onclick="event.stopPropagation()">
    <form id="order">
      <label>Dish <input name="dish" required></label>
      <button name="kind" value="fast">Order</button>
      <button formnovalidate value="draft" name="kind">Draft</button>
    </form>
  </div>
  <form id="search"><label>Find <input name="find"></label></form>
  <button form="order" name="kind" value="outside">Order outside</button>
  <button id="ask">Ask</button>
  <dialog id="dialog"><form method="dialog"><button value="yes">Yes</button></form>
    <button type="button" class="copy">Copy in dialog</button></dialog>
  <button type="button" class="copy">Copy</button>
  <button type="button" id="cancelled" onclick="order.requestSubmit()">Request</button>
  <form id="plain" action="/elsewhere"><input type="hidden" name="a" value="b"><button>Send away</button></form>
  <output id="state"></output><ol id="log"></ol>
  <script>
    const log = (text) => {
      const line = document.createElement("li");
      line.textContent = text;
      document.getElementById("log").append(line);
    };
    document.getElementById("state").textContent = JSON.stringify({
      count: localStorage.count,
      has: "theme" in localStorage,
      json: JSON.stringify(localStorage),
      keys: Object.keys(localStorage),
      length: localStorage.length,
      missing: localStorage.getItem("missing"),
      storage: localStorage instanceof Storage,
      stored: localStorage.getItem("theme"),
      theme,
    });
    document.getElementById("order").addEventListener("submit", (event) => {
      event.preventDefault();
      const data = new FormData(event.target, event.submitter);
      log("order " + data.get("dish") + " " + data.get("kind"));
    });
    document.getElementById("search").onsubmit = () => {
      log("search " + new FormData(document.getElementById("search")).get("find"));
      return false;
    };
    const dialog = document.getElementById("dialog");
    document.getElementById("ask").onclick = () => dialog.showModal();
    dialog.addEventListener("close", () => log("closed " + dialog.returnValue));
    for (const button of document.querySelectorAll(".copy")) {
      button.onclick = () => navigator.clipboard.writeText(button.textContent + " é").then(
        () => log("copied, focus " + (document.activeElement === button)),
        ({name}) => log(name),
      );
    }
    navigator.clipboard.readText().catch(({name}) => log("read " + name));
  </script>`;

/** Use the page and compare what it reports. */
async function expectHabits(page: Page, preview: FrameLocator | Page): Promise<void> {
  const log = preview.locator("#log li");
  const button = (name: string) => preview.getByRole("button", {exact: true, name});
  await expect(preview.locator("#state")).toHaveText(JSON.stringify({
    count: "2",
    has: true,
    json: '{"theme":"dark","count":"2"}',
    keys: ["theme", "count"],
    length: 2,
    missing: null,
    storage: true,
    stored: "dark",
    theme: "light",
  }));
  await expect(log).toHaveText(["read NotAllowedError"]);

  // The browser shows its message about the empty field, and no event occurs.
  await button("Order").click();
  await button("Request").click();
  await expect(preview.getByLabel("Dish")).toBeFocused();
  await button("Draft").click();
  await expect(log.last()).toHaveText("order  draft");
  await preview.getByLabel("Dish").fill("Rice");
  await button("Order").click();
  await expect(log.last()).toHaveText("order Rice fast");
  await button("Order outside").click();
  await expect(log.last()).toHaveText("order Rice outside");
  await button("Request").click();
  await expect(log.last()).toHaveText("order Rice null");
  await preview.getByLabel("Dish").fill("Soup");
  await preview.getByLabel("Dish").press("Enter");
  await expect(log.last()).toHaveText("order Soup fast");
  await preview.getByLabel("Find").fill("tea");
  await preview.getByLabel("Find").press("Enter");
  await expect(log.last()).toHaveText("search tea");

  await button("Copy").click();
  await expect(log.last()).toHaveText("copied, focus true");
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("Copy é");
  await button("Ask").click();
  await button("Copy in dialog").click();
  await expect(log).toHaveCount(9);
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("Copy in dialog é");
  await button("Yes").click();
  await expect(log.last()).toHaveText("closed yes");
  await expect(log).toHaveCount(10);
}

test.describe("Functions of the browser in a page", () => {
  let fixture: BrowserFixture;

  test.beforeEach(async ({browser}) => {
    fixture = await startBrowserFixture(browser);
    await fixture.context.grantPermissions(["clipboard-read", "clipboard-write"], {
      origin: fixture.server.baseUrl,
    });
    await localLogin(fixture);
  });
  test.afterEach(async () => {
    await stopBrowserFixture(fixture);
  });

  const openHabits = async (): Promise<FrameLocator> => {
    const {artifact} = await publishFiles(fixture, [htmlPage("index.html", habitPage)], {mode: "interact"});
    await fixture.page.goto(
      `${fixture.server.baseUrl}/review?project=${artifact.projectId}&artifact=${artifact.id}`,
    );
    return previewOf(fixture.page);
  };

  test("RTM-029-B: storage, the submit event, and the copy function of a page work in Review", async () => {
    await expectHabits(fixture.page, await openHabits());
  });

  test("RTM-029-F: a form sends nothing, the storage ends with the page and has a limit, and the sandbox gets no permission", async () => {
    const {page} = fixture;
    const preview = await openHabits();
    const messages: string[] = [];
    const requests: string[] = [];
    page.on("console", (message) => messages.push(message.text()));
    page.on("request", (request) => requests.push(request.url()));
    await preview.getByRole("button", {name: "Send away"}).click();
    await expect.poll(() => messages)
      .toContainEqual(expect.stringContaining("A form does not send its data in Review"));
    expect(requests.filter((url) => url.includes("elsewhere"))).toEqual([]);
    await expect(preview.locator("h1")).toHaveText("Habits");

    expect(await preview.locator("body").evaluate(() => {
      try {
        localStorage.setItem("large", "a".repeat(5_000_001));
      } catch (cause) {
        return cause instanceof DOMException ? cause.name : null;
      }
      return "stored";
    })).toBe("QuotaExceededError");
    await expect(page.frameLocator(".as-artifact-frame").locator("iframe"))
      .toHaveAttribute("sandbox", "allow-scripts");
    // The page starts with "light" again, because the first visit kept nothing.
    await page.reload();
    await expect(preview.locator("#state")).toContainText('"theme":"light"');
  });
});
