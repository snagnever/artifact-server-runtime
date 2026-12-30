import {expect, type FrameLocator, type Page, test} from "@playwright/test";
import {z} from "zod";

import {guideText} from "../../src/mcp/artifact-guide-tool.js";
import {type RequestBody, RestrictedAccessClient} from "../support/restricted-access.js";
import {
  type BrowserFixture,
  startBrowserFixture,
  stopBrowserFixture,
} from "./browser-fixture.js";
import {PageDataFixture, previewOf} from "./page-data-fixture.js";
import {LocalPageServer} from "./page-local-test-fixture.js";

const guide = guideText("simple") ?? "";
/** The example page and the declaration, as an agent copies them from the guide. */
const example = guide.split("```html\n")[1]?.split("```")[0] ?? "";
const declaration = z.record(z.string(), z.json()).parse(
  JSON.parse(/\*\*Declaration:\*\* `([^`]+)`/u.exec(guide)?.[1] ?? "null"),
);

const add = async (page: FrameLocator | Page, name: string) => {
  await page.getByRole("textbox", {name: "New item"}).fill(name);
  await page.getByRole("button", {name: "Add"}).click();
  await expect(page.getByRole("checkbox", {name})).toBeVisible();
};

test.describe("The example of the guide simple", () => {
  let fixture: BrowserFixture;
  let local: LocalPageServer;
  let errors: string[];

  test.beforeEach(async ({browser}) => {
    fixture = await startBrowserFixture(browser);
    local = await LocalPageServer.start();
    errors = [];
    fixture.page.on("pageerror", ({message}) => errors.push(message));
  });

  test.afterEach(async () => {
    await local.stop();
    await stopBrowserFixture(fixture);
  });

  /** Do the steps of the guide with the files that its commands download. */
  const openLocally = async (settings: RequestBody = {}) => {
    const download = async (path: string) =>
      (await fetch(new URL(path, fixture.server.baseUrl))).text();
    local.files = new Map([
      ["/.artifactserver/runtime.js", await download("/page-test.js")],
      ["/.artifactserver/kit/1.css", await download("/page-kit/1.css")],
      ["/.artifactserver/test.json", JSON.stringify({declaration, ...settings})],
      ["/index.html", example],
    ]);
    await fixture.page.goto(local.baseUrl);
    return fixture.page;
  };

  test("AGT-018-B: the example works in the local test, and in Review after one publication call", async () => {
    const page = await openLocally();
    await expect(page.getByText("Nothing to buy. Add the first item.")).toBeVisible();
    await add(page, "Rice");
    await page.getByRole("checkbox", {name: "Rice"}).check();
    await expect(page.getByText("0 of 1 items to buy")).toBeVisible();
    await page.evaluate(`artifactServerTest.changeAs("vis_ben", {
      collection: "items", id: "b1", value: {name: "Milk", done: false},
    })`);
    await expect(page.getByRole("checkbox", {name: "Milk"})).toBeVisible();
    await page.getByRole("button", {name: "Delete Milk"}).click();
    await expect(page.getByRole("checkbox", {name: "Milk"})).toHaveCount(0);

    const pages = await PageDataFixture.start(fixture);
    const member = await pages.signIn("Ada Lovelace", "ada@example.test");
    const client = await RestrictedAccessClient.start(fixture.server, fixture.installation);
    const answer = await client.mcp(
      await client.issueKey(member.actor.id, "Agent of Ada"),
      "artifact_publish_text",
      {
        files: [{path: "index.html", text: example}],
        idempotencyKey: crypto.randomUUID(),
        name: "Shopping list",
        runtime: declaration,
      },
    );
    const {links} = z.object({links: z.object({artifact: z.url()}).loose()}).loose()
      .parse(answer.structured);
    await page.goto(links.artifact);
    await page.getByRole("button", {exact: true, name: "Allow"}).click();
    const preview = previewOf(page);
    await add(preview, "Bread");
    await page.reload();
    await expect(preview.getByRole("checkbox", {name: "Bread"})).toBeVisible();
    expect(errors).toEqual([]);
  });

  for (const read of ["public", "member"]) {
    test(`AGT-018-F: a person without an account sees no controls in a list with read access ${read}, and learns what to do without the list`, async ({browser}) => {
      const pages = await PageDataFixture.start(fixture);
      const published = await pages.publish(
        [{bytes: new TextEncoder().encode(example), mediaType: "text/html; charset=utf-8", path: "index.html"}],
        {data: {collections: {items: {read, write: "member"}}}, version: 1},
        "public_link",
      );
      const saved = await fetch(
        `${fixture.server.baseUrl}/api/v1/artifacts/${published.artifact.id}/data/shared/items/one`,
        {
          body: JSON.stringify({expectedRevision: 0, value: {done: false, name: "Bread"}}),
          headers: {
            Authorization: `Bearer ${fixture.installation.apiToken}`,
            "Content-Type": "application/json",
          },
          method: "PUT",
        },
      );
      expect(saved.status).toBe(200);
      const context = await browser.newContext();
      try {
        const visit = await context.newPage();
        await visit.goto(published.links.artifact);
        const list = visit.frameLocator("body > iframe");
        await expect(list.getByRole("textbox", {name: "New item"})).toBeHidden();
        if (read === "public") {
          await expect(list.getByText("1 of 1 items to buy")).toBeVisible();
          await expect(list.getByRole("checkbox", {name: "Bread"})).toBeDisabled();
          await expect(list.getByRole("button", {name: "Delete Bread"})).toBeHidden();
          await expect(list.getByRole("alert")).toBeHidden();
        } else {
          await expect(list.getByText("The list is not available.")).toBeVisible();
          await expect(list.getByRole("alert")).toHaveText("Sign in to use this list.");
          await expect(list.getByText("Bread")).toHaveCount(0);
        }
      } finally {
        await context.close();
      }
    });
  }

  test("AGT-018-F: the example says what failed, keeps the typed text, and works again", async () => {
    const page = await openLocally({answers: {consent: false}});
    await expect(page.getByRole("alert")).toHaveText("Allow the stored data to use this list.");
    await page.evaluate("artifactServerTest.configure({answers: {consent: true}})");
    await page.getByRole("button", {name: "Try again"}).click();
    await expect(page.getByRole("alert")).toBeHidden();
    await add(page, "Rice");

    await page.evaluate(`artifactServerTest.configure({failures: {merge: "failed", set: "quota_exceeded"}})`);
    const name = page.getByRole("textbox", {name: "New item"});
    await name.fill("Milk");
    await name.press("Enter");
    await expect(page.getByRole("alert")).toHaveText("The list is full. Delete some items.");
    await expect(name).toHaveValue("Milk");
    await page.getByRole("checkbox", {name: "Rice"}).click();
    await expect(page.getByRole("alert")).toHaveText("The last change was not saved.");
    await expect(page.getByRole("checkbox", {name: "Rice"})).not.toBeChecked();

    await page.evaluate("artifactServerTest.configure({failures: {}})");
    await add(page, "w".repeat(80));
    await page.setViewportSize({height: 800, width: 400});
    expect(await page.evaluate("document.documentElement.scrollWidth <= innerWidth")).toBe(true);
    expect(errors).toEqual([]);
  });
});
