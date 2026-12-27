import {createHash, randomBytes} from "node:crypto";

import {expect, test} from "@playwright/test";
import {z} from "zod";

import {publishNew, type PublishResponse} from "../support/publishing.js";
import {
  type BrowserFixture,
  startBrowserFixture,
  stopBrowserFixture,
} from "./browser-fixture.js";
import {htmlPage, PageDataFixture} from "./page-data-fixture.js";
import {publishFiles} from "./review-files-fixture.js";

/** A page that lists and reads the files of the artifact in its field. */
const readerPage = htmlPage("index.html", `
  <head><title>Reader</title><script src="/.artifactserver/runtime.js"></script></head>
  <label>Artifact <input id="artifact"></label>
  <label>Path <input id="path"></label>
  <button type="button" id="list">List</button>
  <button type="button" id="read">Read</button>
  <p id="result"></p>
  <script>
    const {projectFiles} = window.artifactServer;
    const value = (id) => document.getElementById(id).value;
    const hex = (bytes) => [...new Uint8Array(bytes)]
      .map((byte) => byte.toString(16).padStart(2, "0")).join("");
    const readAll = async (offset, parts) => {
      const part = await projectFiles.read(value("artifact"), value("path"), {offset});
      const all = [...parts, part];
      return part.nextOffset === null ? all : readAll(part.nextOffset, all);
    };
    const calls = {
      list: async () => {
        const {files, name, number} = await projectFiles.list(value("artifact"));
        return [name, number, ...files.map(({path, size}) => path + ":" + size)].join(" ");
      },
      read: async () => {
        const parts = await readAll(0, []);
        const content = new Blob(parts.map((part) => part.content));
        const digest = hex(await crypto.subtle.digest("SHA-256", await content.arrayBuffer()));
        return [parts.length, content.size, parts[0].mediaType, digest === parts[0].sha256, digest].join(" ");
      },
    };
    let count = 0;
    for (const [id, call] of Object.entries(calls)) {
      document.getElementById(id).addEventListener("click", async () => {
        const answer = await call().catch(({code}) => "Error: " + code);
        count += 1;
        document.getElementById("result").textContent = count + " " + answer;
      });
    }
    document.body.dataset.ready = "true";
  </script>`);

const projectSchema = z.object({project: z.object({id: z.string()}).loose()}).loose();

test.describe("Files of other artifacts", () => {
  let fixture: BrowserFixture;
  let pages: PageDataFixture;

  test.beforeEach(async ({browser}) => {
    fixture = await startBrowserFixture(browser);
    pages = await PageDataFixture.start(fixture);
    await pages.signIn("Ana", "ana@example.test");
  });

  test.afterEach(() => stopBrowserFixture(fixture));

  const open = async (reader: PublishResponse, artifacts: readonly string[]) => {
    const {page} = fixture;
    await pages.declare(
      reader,
      {capabilities: {projectFiles: {artifacts: [...artifacts]}}, version: 2},
    );
    const preview = await pages.open(reader);
    await expect(preview.locator("body")).toHaveAttribute("data-ready", "true");
    const ask = async (action: "List" | "Read", artifactId: string, path = "") => {
      await preview.getByLabel("Artifact").fill(artifactId);
      await preview.getByLabel("Path").fill(path);
      await preview.getByRole("button", {exact: true, name: action}).click();
    };
    return {
      ask,
      request: page.getByRole("region", {name: "Data request"}),
      result: preview.locator("#result"),
    };
  };
  test("RTM-021-B: a page reads a file of a declared artifact in parts and gets the exact bytes", async () => {
    const bytes = randomBytes(2 * 1024 * 1024 + 7);
    const source = await publishFiles(fixture, [
      htmlPage("index.html", "<title>Source</title>"),
      {bytes, mediaType: "application/octet-stream", path: "data/ação 1.bin"},
    ], {name: "Source data"});
    const {ask, request, result} = await open(
      await pages.publish([readerPage], null),
      [source.artifact.id],
    );

    await ask("Read", source.artifact.id, "data/ação 1.bin");
    await request.getByRole("button", {name: "See details"}).click();
    await expect(request).toContainText("The page can read the current files of: “Source data”.");
    await expect(request).toContainText("The page can store what it reads");
    await request.getByRole("button", {exact: true, name: "Allow"}).click();
    const digest = createHash("sha256").update(bytes).digest("hex");
    await expect(result).toHaveText(
      `1 3 ${bytes.length} application/octet-stream true ${digest}`,
    );

    // A new version of the other artifact is the current one at the next read.
    await publishFiles(fixture, [htmlPage("index.html", "")], {previous: source});
    await ask("List", source.artifact.id);
    await expect(result).toHaveText("2 Source data 2 index.html:38");
    await ask("Read", source.artifact.id, "data/ação 1.bin");
    await expect(result).toHaveText("3 Error: not_found");
  });

  test("RTM-021-F: an undeclared artifact and an artifact of another project are refused, and a restricted artifact answers like an unknown one and is not named in the consent request", async () => {
    // Each publication names a project after the second project exists.
    const {client} = pages;
    const owner = await client.member("Olga", "olga@example.test");
    const other = async (name: string, access: "account_required" | "restricted") =>
      (await client.publish(owner, fixture.installation, name, access)).artifact.id;
    const [reader, visible, hidden, undeclared] = await Promise.all([
      pages.publish([readerPage], null),
      other("Visible plan", "account_required"),
      other("Hidden plan", "restricted"),
      other("Undeclared plan", "account_required"),
    ]);
    const created = await client.api(
      client.administrator,
      "POST",
      "/api/v1/projects",
      {name: "Elsewhere"},
    );
    expect(created.status).toBe(201);
    const {project} = projectSchema.parse(await created.json());
    const foreign = (await publishNew(fixture.server, fixture.installation, {
      accessSetting: "account_required",
      content: "<!doctype html><title>Foreign plan</title>",
      idempotencyKey: crypto.randomUUID(),
      name: "Foreign plan",
      projectId: project.id,
    })).body.artifact.id;
    const unknown = "art_unknown";
    const {ask, request, result} = await open(reader, [visible, hidden, foreign, unknown]);

    await ask("List", visible);
    await expect(request).toContainText("“Visible plan”");
    await request.getByRole("button", {name: "See details"}).click();
    await expect(request).toContainText("The page also names 3 artifacts that you cannot open.");
    await expect(request).not.toContainText("Hidden plan");
    await expect(request).not.toContainText("Foreign plan");
    await request.getByRole("button", {exact: true, name: "Allow"}).click();
    await expect(result).toHaveText(/^1 Visible plan 1 index\.html:\d+$/u);

    await ask("List", undeclared);
    await expect(result).toHaveText("2 Error: not_declared");
    await ask("List", hidden);
    await expect(result).toHaveText("3 Error: not_found");
    await ask("List", unknown);
    await expect(result).toHaveText("4 Error: not_found");
    await ask("Read", foreign, "index.html");
    await expect(result).toHaveText("5 Error: not_found");
    await ask("Read", hidden, "index.html");
    await expect(result).toHaveText("6 Error: not_found");
    await ask("Read", visible, "missing.txt");
    await expect(result).toHaveText("7 Error: not_found");
  });
});
