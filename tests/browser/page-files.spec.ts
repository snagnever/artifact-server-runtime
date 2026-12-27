import {expect, type FrameLocator, test} from "@playwright/test";

import {
  startBrowserFixture,
  stopBrowserFixture,
  type BrowserFixture,
} from "./browser-fixture.js";
import {htmlPage, PageDataFixture, previewOf} from "./page-data-fixture.js";

/** A page that stores the files a person selects, and shows each stored file. */
const albumPage = htmlPage("index.html", `
  <head><title>Album</title><script src="/.artifactserver/runtime.js"></script></head>
  <h1>Album</h1>
  <label>Add a file <input type="file" id="file"></label>
  <button type="button" id="long">Name with a path</button>
  <p id="result"></p>
  <ul id="files"></ul>
  <script>
    const {files} = window.artifactServer;
    const result = document.getElementById("result");
    const show = async () => {
      const {files: stored} = await files.list();
      document.getElementById("files").replaceChildren(...stored.map((file) => {
        const item = document.createElement("li");
        const image = document.createElement("img");
        const remove = document.createElement("button");
        image.alt = file.name;
        image.src = files.url(file.id);
        remove.type = "button";
        remove.textContent = "Delete " + file.name;
        remove.addEventListener("click", () => attempt(() => files.delete(file.id)));
        item.append(file.name + " (" + file.size + ")", image, remove);
        if (file.mediaType === "text/markdown") {
          const text = document.createElement("pre");
          fetch(files.url(file.id)).then((answer) => answer.text())
            .then((content) => { text.textContent = content; });
          item.append(text);
        }
        return item;
      }));
    };
    let count = 0;
    const attempt = async (call) => {
      const answer = await call().then(() => "done", ({code}) => code);
      await show();
      count += 1;
      result.textContent = count + " " + answer;
    };
    document.getElementById("file").addEventListener("change", ({target}) =>
      attempt(() => files.upload(target.files[0])));
    document.getElementById("long").addEventListener("click", () =>
      attempt(() => files.upload(new Blob(["x"]), {name: "../x"})));
    show().catch(({code}) => { result.textContent = code; });
  </script>`);

const declaration = {
  capabilities: {files: {read: "public", write: "author"}},
  version: 2,
};
const png = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64",
);
const svg = (content: string) =>
  Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8">${content}</svg>`);

/** Wait until the browser has decoded the image with this name. */
async function expectShown(preview: FrameLocator, name: string, width: number) {
  await expect(preview.getByRole("img", {name})).toHaveJSProperty("naturalWidth", width);
}

test.describe("Uploaded files of a page", () => {
  let fixture: BrowserFixture;
  let pages: PageDataFixture;

  test.beforeEach(async ({browser}) => {
    fixture = await startBrowserFixture(browser);
    pages = await PageDataFixture.start(fixture);
  });

  test.afterEach(() => stopBrowserFixture(fixture));

  test("RTM-017-B: a person uploads an image that appears after a reload and for a person without an account, and deletes it", async ({browser}) => {
    const {page} = fixture;
    await pages.signIn("Ana", "ana@example.test");
    const published = await pages.publish([albumPage], declaration, "public_link");
    const preview = await pages.open(published);
    const request = page.getByRole("region", {name: "Data request"});
    await request.getByRole("button", {name: "See details"}).click();
    await expect(request).toContainText("Files in this artifact");
    await expect(request).toContainText("Everyone who can open the artifact can open these files.");
    await request.getByRole("button", {exact: true, name: "Allow"}).click();
    const result = preview.locator("#result");
    const select = (name: string, mimeType: string, buffer: Buffer) =>
      preview.getByLabel("Add a file").setInputFiles({buffer, mimeType, name});

    await select("dot.png", "image/png", png);
    await expect(result).toHaveText("1 done");
    await expectShown(preview, "dot.png", 1);
    await select("square.svg", "image/svg+xml", svg('<rect width="8" height="8"/>'));
    await expect(result).toHaveText("2 done");
    await expectShown(preview, "square.svg", 8);
    await select("bad.svg", "image/svg+xml", svg("<script>1</script>"));
    await expect(result).toHaveText("3 file_refused");
    // The bridge of the page and the server have the same limit.
    const maximumBytes = 32 * 1024 * 1024;
    await select("large.bin", "", Buffer.alloc(maximumBytes + 1));
    await expect(result).toHaveText("4 too_large");
    await select("largest.bin", "", Buffer.alloc(maximumBytes));
    await expect(result).toHaveText("5 done");
    await preview.getByRole("button", {name: "Name with a path"}).click();
    await expect(result).toHaveText("6 invalid_request");

    // A browser often does not know the type of a Markdown file.
    await select("notes.md", "", Buffer.from("# Notes\n\nSão Paulo\n"));
    await expect(result).toHaveText("7 done");

    await page.reload();
    await expectShown(previewOf(page), "dot.png", 1);
    await expect(previewOf(page).locator("pre")).toHaveText("# Notes\n\nSão Paulo\n");
    await expect(previewOf(page).getByRole("listitem")).toHaveCount(4);

    const visitor = await browser.newContext();
    try {
      const viewer = await visitor.newPage();
      await viewer.goto(`${fixture.server.baseUrl}/view/${published.artifact.id}`);
      const shown = viewer.frameLocator("body > iframe");
      await expectShown(shown, "dot.png", 1);
      await shown.getByRole("button", {name: "Delete dot.png"}).click();
      await expect(shown.locator("#result")).toHaveText("1 access_denied");
    } finally {
      await visitor.close();
    }

    await previewOf(page).getByRole("button", {name: "Delete dot.png"}).click();
    await expect(previewOf(page).locator("#result")).toHaveText("1 done");
    await expect(previewOf(page).getByRole("listitem")).toHaveCount(3);
  });
});
