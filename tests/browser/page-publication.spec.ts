import {expect, test} from "@playwright/test";
import {z} from "zod";

import type {PublishResponse} from "../support/publishing.js";
import {
  type BrowserFixture,
  startBrowserFixture,
  stopBrowserFixture,
} from "./browser-fixture.js";
import {htmlPage, PageDataFixture, type SignedInMember} from "./page-data-fixture.js";
import {publishFiles} from "./review-files-fixture.js";

/** A list whose lines are in their own file, with one button for each call. */
const listPage = htmlPage("index.html", `
  <head><title>List</title><script src="/.artifactserver/runtime.js"></script></head>
  <h1>List</h1>
  <ul></ul>
  <label>New line <input></label>
  <p id="result"></p>
  <script>
    const {publish} = window.artifactServer;
    const address = new URL("data.json", document.baseURI);
    const read = async () => (await fetch(address)).json();
    const save = async (line, rest) => {
      const list = [...await read(), line];
      return publish.save({
        files: [{path: "data.json", text: JSON.stringify(list, null, 2)}],
        ...rest,
      });
    };
    read().then((list) => {
      document.querySelector("ul").replaceChildren(...list.map((line) => {
        const item = document.createElement("li");
        item.textContent = line;
        return item;
      }));
      document.body.dataset.ready = "true";
    });
    const file = (path, text = "x") => ({path, text});
    const calls = {
      "Save": () => save(document.querySelector("input").value),
      "Reorganize": () => publish.save({files: [file("notes/new.txt", "a\\nb")], remove: ["old.txt"]}),
      "Save nothing": () => publish.save({files: []}),
      "Save twice": () => publish.save({files: [file("a.txt"), file("a.txt")]}),
      "Remove a missing file": () => publish.save({files: [file("a.txt")], remove: ["b.txt"]}),
      "Save too much": () => publish.save({files: [file("a.txt", "x".repeat(1024 * 1024 + 1))]}),
      "Save a wrong path": () => publish.save({files: [file("../a.txt")]}),
      "Change everything else": () => save("x", {
        accessSetting: "public_link",
        artifactId: "art_other",
        declaration: null,
        name: "Other",
        tags: ["other"],
      }),
    };
    let count = 0;
    for (const [name, call] of Object.entries(calls)) {
      const button = document.createElement("button");
      button.textContent = name;
      button.type = "button";
      button.addEventListener("click", async () => {
        const answer = await call().catch(({code}) => "Error: " + code);
        count += 1;
        document.getElementById("result").textContent = count + " " + JSON.stringify(answer);
      });
      document.body.append(button);
    }
  </script>`);
const textFile = (path: string, mediaType: string, text: string) =>
  ({bytes: new TextEncoder().encode(text), mediaType, path});
const files = [
  listPage,
  textFile("data.json", "application/json", '[\n  "Milk"\n]'),
  textFile("old.txt", "text/plain; charset=utf-8", "old"),
];

const declaration = {capabilities: {publish: {}}, version: 2};
const versionsSchema = z.object({
  versions: z.array(z.object({
    version: z.object({
      id: z.string(),
      number: z.number(),
      publishedByPage: z.boolean(),
      publisherPrincipalId: z.string(),
    }).loose(),
  }).loose()),
}).loose();
const actionsSchema = z.object({
  actions: z.array(z.object({
    action: z.string(),
    byPage: z.boolean(),
    principalId: z.string(),
  }).loose()),
}).loose();
const runtimeSchema = z.object({declaration: z.unknown()}).loose();
const artifactSchema = z.object({
  artifact: z.object({accessSetting: z.string(), name: z.string()}).loose(),
  current: z.object({
    manifest: z.object({entries: z.array(z.object({path: z.string()}).loose())}).loose(),
    version: z.object({id: z.string()}).loose(),
  }).loose(),
}).loose();

test.describe("Publication by a page", () => {
  let fixture: BrowserFixture;
  let pages: PageDataFixture;
  let ana: SignedInMember;

  test.beforeEach(async ({browser}) => {
    fixture = await startBrowserFixture(browser);
    pages = await PageDataFixture.start(fixture);
    ana = await pages.signIn("Ana", "ana@example.test");
  });

  test.afterEach(() => stopBrowserFixture(fixture));

  const read = async <Value>(
    published: PublishResponse,
    suffix: string,
    schema: z.ZodType<Value>,
  ): Promise<Value> => {
    const response = await pages.client.api(
      pages.client.administrator,
      "GET",
      `/api/v1/artifacts/${published.artifact.id}${suffix}?projectId=${published.artifact.projectId}`,
    );
    expect(response.status).toBe(200);
    return schema.parse(await response.json());
  };
  const versions = async (published: PublishResponse) =>
    (await read(published, "/versions", versionsSchema)).versions.map(({version}) => version);

  test("RTM-019-B: a page saves an edited list as a new version after the person reads the change, and Review opens it with the person as publisher", async ({browser}) => {
    const {page} = fixture;
    const published = await pages.publish(files, declaration, "public_link");
    const preview = await pages.open(published);
    const click = (name: string) => preview.getByRole("button", {exact: true, name}).click();
    const confirmation = page.getByRole("region", {name: "Confirmation"});
    await expect(preview.getByRole("listitem")).toHaveText(["Milk"]);

    await preview.getByLabel("New line").fill("Bread \u202Edaerb");
    await click("Save");
    const request = page.getByRole("region", {name: "Data request"});
    await request.getByRole("button", {name: "See details"}).click();
    await expect(request).toContainText("The page can change the files of this artifact as a new version.");
    await request.getByRole("button", {exact: true, name: "Allow"}).click();
    await expect(confirmation).toContainText("The page made these changes to version 1.");
    await expect(confirmation).toContainText("Changed: data.json");
    await expect(confirmation).toContainText("2 lines added, 1 line removed");
    await confirmation.getByText("Changed: data.json").click();
    // The person sees the mark that reverses the text.
    await expect(confirmation.locator("pre"))
      .toHaveText('  [ -   "Milk" +   "Milk", +   "Bread \\u{202e}daerb"   ]', {useInnerText: false});
    expect(await versions(published)).toHaveLength(1);
    await confirmation.getByRole("button", {name: "Publish version"}).click();

    await expect(preview.getByRole("listitem")).toHaveText(["Milk", "Bread \u202Edaerb"]);
    const [second] = await versions(published);
    expect(second).toMatchObject({
      number: 2,
      publishedByPage: true,
      publisherPrincipalId: ana.actor.id,
    });
    // The address follows the current version again.
    await expect.poll(() => new URL(page.url()).searchParams.get("version")).toBeNull();

    // A person without an account reads the new list, and cannot publish.
    const visitor = await browser.newContext();
    try {
      const viewer = await visitor.newPage();
      await viewer.goto(`${fixture.server.baseUrl}/view/${published.artifact.id}`);
      const shown = viewer.frameLocator("body > iframe");
      await expect(shown.getByRole("listitem")).toHaveText(["Milk", "Bread \u202Edaerb"]);
      await shown.getByRole("button", {exact: true, name: "Save"}).click();
      await expect(shown.locator("#result")).toHaveText('1 "Error: access_denied"');
      await expect(viewer.getByRole("link", {name: "Open in Artifact Lib"})).toBeVisible();
    } finally {
      await visitor.close();
    }

    // The consent applies to the declaration, so Review does not ask again.
    await click("Reorganize");
    await expect(confirmation).toContainText("Added: notes/new.txt");
    await expect(confirmation).toContainText("Removed: old.txt");
    await confirmation.getByRole("button", {name: "Publish version"}).click();
    await expect.poll(async () => (await versions(published)).length).toBe(3);
    const saved = await read(published, "", artifactSchema);
    expect(saved.current.manifest.entries.map(({path}) => path).toSorted())
      .toEqual(["data.json", "index.html", "notes/new.txt"]);

    expect((await read(published, "/actions", actionsSchema)).actions
      .filter(({action}) => action === "publish")
      .map(({byPage, principalId}) => [byPage, principalId === ana.actor.id]))
      .toEqual([[true, true], [true, true], [false, false]]);
    await page.getByRole("tab", {name: "Details"}).click();
    await expect(page.getByText("Published from the page")).toHaveCount(2);
  });

  test("RTM-019-F: a refused confirmation, a person without the right to publish, and a newer current version create no version, and the page cannot change its declaration or access setting", async () => {
    const {page} = fixture;
    const published = await pages.publish(files, declaration);
    const preview = await pages.open(published);
    const result = preview.locator("#result");
    const click = (name: string) => preview.getByRole("button", {exact: true, name}).click();
    const confirmation = page.getByRole("region", {name: "Confirmation"});
    const refuse = () => confirmation.getByRole("button", {name: "Don’t publish"}).click();
    await expect(preview.locator("body")).toHaveAttribute("data-ready", "true");

    await click("Save");
    await page.getByRole("region", {name: "Data request"})
      .getByRole("button", {exact: true, name: "Allow"}).click();
    await refuse();
    await expect(result).toHaveText('1 "Error: declined"');
    await click("Save nothing");
    await expect(result).toHaveText('2 "Error: invalid_request"');
    await click("Save twice");
    await expect(result).toHaveText('3 "Error: invalid_request"');
    await click("Remove a missing file");
    await expect(result).toHaveText('4 "Error: invalid_request"');
    await click("Save too much");
    await expect(result).toHaveText('5 "Error: too_large"');
    await expect(confirmation).toHaveCount(0);
    // The server also refuses what Review did not check.
    await click("Save a wrong path");
    await confirmation.getByRole("button", {name: "Publish version"}).click();
    await expect(result).toHaveText('6 "Error: invalid_request"');
    expect(await versions(published)).toHaveLength(1);

    // Another person publishes while the question is open.
    await click("Reorganize");
    await expect(confirmation).toContainText("Added: notes/new.txt");
    await publishFiles(fixture, files, {previous: published});
    await confirmation.getByRole("button", {name: "Publish version"}).click();
    await expect(result).toHaveText('7 "Error: conflict"');
    await click("Reorganize");
    await expect(result).toHaveText('8 "Error: conflict"');
    await expect(confirmation).toHaveCount(0);
    expect((await versions(published)).map(({number, publishedByPage}) => [number, publishedByPage]))
      .toEqual([[2, false], [1, false]]);

    // The page names other fields. No call of the page can send them.
    const before = await read(published, "", artifactSchema);
    await page.goto(
      `${fixture.server.baseUrl}/review?project=${published.artifact.projectId}&artifact=${published.artifact.id}`,
    );
    await expect(preview.locator("body")).toHaveAttribute("data-ready", "true");
    await click("Change everything else");
    await confirmation.getByRole("button", {name: "Publish version"}).click();
    await expect(preview.getByRole("listitem")).toHaveText(["Milk", "x"]);
    const after = await read(published, "", artifactSchema);
    expect(after.artifact).toEqual({
      ...before.artifact,
      currentVersionId: after.current.version.id,
    });
    expect(await read(published, "/runtime", runtimeSchema)).toMatchObject({
      declaration: {capabilities: {publish: {}}, version: 2},
    });
    expect(await versions(published)).toHaveLength(3);

    const current = {
      ...published,
      version: {...published.version, id: after.current.version.id},
    };
    await pages.declare(current, {capabilities: {downloads: {}}, version: 2});
    await click("Reorganize");
    await expect(result).toHaveText('1 "Error: not_declared"');
    await pages.declare(current, declaration);
    expect((await pages.client.api(
      pages.client.administrator,
      "POST",
      `/api/v1/projects/${published.artifact.projectId}/archive`,
    )).status).toBe(200);
    await page.reload();
    await expect(preview.locator("body")).toHaveAttribute("data-ready", "true");
    await click("Reorganize");
    await expect(result).toHaveText('1 "Error: access_denied"');
    await expect(confirmation).toHaveCount(0);
    expect(await versions(published)).toHaveLength(3);
  });
});
