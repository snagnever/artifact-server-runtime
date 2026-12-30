import {readFile} from "node:fs/promises";

import {expect, type Locator, type Page, test} from "@playwright/test";

import {
  startBrowserFixture,
  stopBrowserFixture,
  type BrowserFixture,
} from "./browser-fixture.js";
import {createThreadOverApi} from "./comment-api.js";
import {htmlPage, PageDataFixture} from "./page-data-fixture.js";

const binary = Uint8Array.from({length: 256}, (_, value) => value);

/** A page with one button for each call. The result shows below the buttons. */
const actionPage = htmlPage("index.html", `
  <head><title>Tools</title><script src="/.artifactserver/runtime.js"></script></head>
  <h1>Tools</h1><p id="result"></p>
  <script>
    const {capabilities, downloads, interface: panels} = window.artifactServer;
    const binary = Uint8Array.from({length: 256}, (_, value) => value);
    const text = {content: "Olá\\r\\n", mediaType: "text/csv", name: "list.csv"};
    const calls = {
      "Capabilities": () => capabilities(),
      "Large": () => downloads.save({content: new Blob([new Uint8Array(50 * 1024 * 1024 + 1)]), name: "a"}),
      "Path": () => downloads.save({content: "x", name: "../../etc/evil\\u202Efdp.exe"}),
      "Save binary": () => downloads.save({content: new Blob([binary]), name: "bytes.bin"}),
      "Save text": () => downloads.save(text),
      "Two": () => Promise.allSettled([downloads.save(text), downloads.save(text)])
        .then((all) => all.map(({reason}) => reason?.code ?? "saved")),
      "Unnamed": () => downloads.save({content: "x"}),
      "Open comments": () => panels.open("comments"),
      "Open people": () => panels.open("people"),
      "Open settings": () => panels.open("settings"),
      "Open share": () => panels.open("share"),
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

const declaration = {
  capabilities: {downloads: {}, interface: {hide: ["share", "comments", "people"]}},
  version: 2,
};

/** Click one button of the confirmation and return the bytes of the saved file. */
async function savedFile(page: Page, save: Locator): Promise<{
  readonly bytes: Uint8Array;
  readonly name: string;
}> {
  const [download] = await Promise.all([page.waitForEvent("download"), save.click()]);
  return {
    bytes: new Uint8Array(await readFile(await download.path())),
    name: download.suggestedFilename(),
  };
}

test.describe("Files and panels of a page", () => {
  let fixture: BrowserFixture;
  let pages: PageDataFixture;

  test.beforeEach(async ({browser}) => {
    fixture = await startBrowserFixture(browser);
    pages = await PageDataFixture.start(fixture);
  });

  test.afterEach(() => stopBrowserFixture(fixture));

  test("RTM-015-B: a person saves a text file and a binary file with exact bytes, and a page with hidden Review buttons opens each panel", async () => {
    const {page} = fixture;
    const published = await pages.publish([actionPage], declaration);
    await createThreadOverApi(fixture, {
      artifactId: published.artifact.id, body: "Check the list", idempotencyKey: "comment-behind-hidden-buttons",
      projectId: published.artifact.projectId, versionId: published.version.id,
    });
    const preview = await pages.open(published);
    const result = preview.locator("#result");
    const click = (name: string) => preview.getByRole("button", {exact: true, name}).click();
    const confirmation = page.getByRole("region", {name: "Confirmation"});
    const save = confirmation.getByRole("button", {name: "Save file"});

    await click("Save text");
    const request = page.getByRole("region", {name: "Data request"});
    await request.getByRole("button", {name: "See details"}).click();
    await expect(request).toContainText("You confirm each file before it is saved");
    await expect(request).toContainText("It hides the Artifact Lib buttons for some of them");
    await expect(confirmation).toHaveCount(0);
    await request.getByRole("button", {exact: true, name: "Allow"}).click();
    await expect(confirmation).toContainText("list.csv");
    await expect(confirmation).toContainText("text/csv, 6 B");
    expect(await savedFile(page, save)).toEqual({
      bytes: new Uint8Array(new TextEncoder().encode("Olá\r\n")),
      name: "list.csv",
    });
    await expect(result).toHaveText('1 {"name":"list.csv","size":6}');
    await click("Save binary");
    await expect(confirmation).toContainText("application/octet-stream, 256 B");
    expect(await savedFile(page, save)).toEqual({bytes: binary, name: "bytes.bin"});

    await expect(page.getByRole("button", {name: "Share"})).toHaveCount(0);
    await expect(page.getByRole("tab", {name: /Comments/u})).toHaveCount(0);
    await page.getByRole("button", {name: "Close inspector"}).click();
    await page.getByRole("button", {exact: true, name: "Open inspector"}).click();
    await click("Open comments");
    await expect(page.getByRole("tab", {name: /Comments/u})).toHaveAttribute("aria-selected", "true");
    const share = page.getByRole("dialog", {name: "Share artifact"});
    const closeShare = async () => {
      // Before this, the keyboard still belongs to the page.
      await expect(share.getByRole("heading", {level: 2})).toBeFocused();
      await page.keyboard.press("Escape");
      await expect(share).toHaveCount(0);
    };
    await click("Open share");
    await expect(share.getByRole("button", {name: "Copy link"})).toBeVisible();
    await expect(share.getByRole("combobox", {name: "Who can open it"})).toHaveCount(0);
    await closeShare();
    await click("Open people");
    await expect(share.getByRole("combobox", {name: "Who can open it"})).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(share).toHaveCount(0);
    await click("Open settings");
    await expect(result).toHaveText('6 "Error: invalid_request"');

    // The same page in full screen.
    await page.getByRole("button", {exact: true, name: "Full screen"}).click();
    const controls = page.getByRole("toolbar", {name: "Artifact viewer controls"});
    await expect(controls.getByRole("button", {name: /Comments/u})).toHaveCount(0);
    await expect(controls.getByRole("button", {name: "More"})).toBeVisible();
    await click("Open share");
    await expect(share).toBeVisible();
    await closeShare();
    await click("Open comments");
    // The page opens the small list, which leads to the panel.
    await expect(controls).toBeVisible();
    await page.getByRole("button", {name: "Open the comments panel"}).click();
    await expect(controls).toHaveCount(0);
    await expect(page.getByRole("tab", {name: /Comments/u})).toHaveAttribute("aria-selected", "true");
  });

  test("RTM-015-F: no file is saved without a confirmation, a name has no path, a large file is refused, and the person can show the Review buttons again", async () => {
    const {page} = fixture;
    let downloads = 0;
    page.on("download", () => {
      downloads += 1;
    });
    const published = await pages.publish([actionPage], declaration);
    const preview = await pages.open(published);
    const result = preview.locator("#result");
    const click = (name: string) => preview.getByRole("button", {exact: true, name}).click();
    const confirmation = page.getByRole("region", {name: "Confirmation"});
    await click("Capabilities");
    await expect(result).toHaveText('1 ["downloads","interface"]');
    await click("Large");
    await page.getByRole("region", {name: "Data request"})
      .getByRole("button", {exact: true, name: "Allow"}).click();
    await expect(result).toHaveText('2 "Error: too_large"');
    await click("Unnamed");
    await expect(result).toHaveText('3 "Error: invalid_request"');
    await expect(confirmation).toHaveCount(0);

    await click("Save text");
    await confirmation.getByRole("button", {name: "Don’t save"}).click();
    await expect(result).toHaveText('4 "Error: declined"');
    expect(downloads).toBe(0);

    await click("Path");
    await expect(confirmation).toContainText("etcevilfdp.exe");
    await click("Open share");
    await expect(result).toHaveText('5 "Error: conflict"');
    await expect(page.getByRole("dialog", {name: "Share artifact"})).toHaveCount(0);
    expect((await savedFile(page, confirmation.getByRole("button", {name: "Save file"}))).name)
      .toBe("etcevilfdp.exe");

    await page.getByRole("button", {name: "Show the buttons"}).click();
    await expect(page.getByRole("button", {name: "Share"})).toBeVisible();
    await expect(page.getByRole("tab", {name: /Comments/u})).toBeVisible();
    await expect(page.getByRole("button", {name: "Show the buttons"})).toHaveCount(0);
  });

  test("RTM-013: a second confirmation is refused, and after 3 refusals in a row the page cannot ask until the artifact opens again", async () => {
    const {page} = fixture;
    const published = await pages.publish([actionPage], declaration);
    let preview = await pages.open(published);
    const click = (name: string) => preview.getByRole("button", {exact: true, name}).click();
    const confirmation = page.getByRole("region", {name: "Confirmation"});
    await click("Two");
    await page.getByRole("region", {name: "Data request"})
      .getByRole("button", {exact: true, name: "Allow"}).click();
    const refuse = confirmation.getByRole("button", {name: "Don’t save"});
    await refuse.click();
    await expect(preview.locator("#result")).toHaveText('1 ["declined","conflict"]');
    await click("Save text");
    await savedFile(page, confirmation.getByRole("button", {name: "Save file"}));
    // The acceptance starts the count again.
    const refuseOne = async (count: number) => {
      await click("Save text");
      await refuse.click();
      await expect(preview.locator("#result")).toHaveText(`${count} "Error: declined"`);
    };
    await refuseOne(3);
    await refuseOne(4);
    await refuseOne(5);
    await click("Save text");
    await expect(preview.locator("#result")).toHaveText('6 "Error: declined"');
    await expect(confirmation).toHaveCount(0);
    preview = await pages.open(published);
    await click("Save text");
    await expect(confirmation).toBeVisible();
  });

  test("RTM-015: the public viewer saves a file after a confirmation and refuses the panels", async ({browser}) => {
    const published = await pages.publish([actionPage], declaration, "public_link");
    const visitor = await browser.newPage();
    await visitor.goto(published.links.artifact);
    await expect(visitor).toHaveURL(new RegExp(`/view/${published.artifact.id}$`, "u"));
    const shown = visitor.frameLocator("body > iframe");
    const click = (name: string) => shown.getByRole("button", {exact: true, name}).click();
    await click("Capabilities");
    await expect(shown.locator("#result")).toHaveText('1 ["downloads"]');
    await click("Open share");
    await expect(shown.locator("#result")).toHaveText('2 "Error: access_denied"');
    await click("Save binary");
    const confirmation = visitor.getByRole("region", {name: "Confirmation"});
    await expect(confirmation).toContainText("bytes.bin");
    expect(await savedFile(visitor, confirmation.getByRole("button", {name: "Save file"})))
      .toEqual({bytes: binary, name: "bytes.bin"});
    await expect(confirmation).toHaveCount(0);
    await visitor.close();
  });
});
