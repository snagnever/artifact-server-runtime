import {expect, test} from "@playwright/test";

import {
  commitStagedUpload,
  createStagedUpload,
  uploadEveryStagedFile,
  type PublishResponse,
} from "../support/publishing.js";
import {
  localLogin,
  startBrowserFixture,
  stopBrowserFixture,
  type BrowserFixture,
} from "./browser-fixture.js";

interface DataFile {
  readonly bytes: Uint8Array;
  readonly mediaType: string;
  readonly path: string;
}

const dataFile = (path: string, mediaType: string, text: string): DataFile =>
  ({bytes: Buffer.from(text), mediaType, path});

test.describe("Preview of data files", () => {
  let fixture: BrowserFixture;

  test.beforeEach(async ({browser}) => {
    fixture = await startBrowserFixture(browser);
  });

  test.afterEach(() => stopBrowserFixture(fixture));

  /** Publish the files with a page as the entry file, and sign in. */
  async function publish(files: readonly DataFile[]): Promise<PublishResponse> {
    const all = [dataFile("index.html", "text/html", "<!doctype html><title>Data</title><p>Page</p>"), ...files];
    const {installation, server} = fixture;
    const upload = await createStagedUpload(server, installation, "index.html", all);
    for (const response of await uploadEveryStagedFile(installation, upload.body, all)) {
      expect(response.ok).toBe(true);
    }
    const {body} = await commitStagedUpload(installation, upload.body, "data-file-preview-1", {
      accessSetting: "account_required", kind: "new_artifact", name: "Data files", tags: [],
    });
    await localLogin(fixture);
    return body;
  }

  const open = (publication: PublishResponse, path: string) =>
    fixture.page.goto(`${fixture.server.baseUrl}/review?${new URLSearchParams({
      artifact: publication.artifact.id,
      path,
      project: "prj_default",
      version: publication.version.id,
    })}`);

  test("PRV-007-B: CSV and TSV files open as a table with their source, and JSON opens as text", async () => {
    const {page} = fixture;
    const csv = 'city;price;note\nSão Paulo;1,5;"two\nlines"\nRecife;2;\n';
    const json = '{"id": 12345678901234567890, "city": "São Paulo"}\n';
    const published = await publish([
      dataFile("data/prices.csv", "text/csv; charset=utf-8", csv),
      dataFile("data/people.tsv", "text/tab-separated-values", "name\tteam\nAna\tA, B\n"),
      dataFile("data/config.json", "application/json; charset=utf-8", json),
      dataFile("data/events.jsonl", "application/x-ndjson", '{"a":1}\n{"a":2}\n'),
    ]);

    await open(published, "data/prices.csv");
    const table = page.getByRole("table");
    await expect(table.getByRole("columnheader")).toHaveText(["", "city", "price", "note"]);
    await expect(table.getByRole("cell")).toHaveText(["São Paulo", "1,5", /two\s+lines/u, "Recife", "2", ""]);
    await expect(page.getByText("2 rows and 3 columns.")).toBeVisible();
    await page.getByRole("tab", {exact: true, name: "Preview"}).focus();
    await page.keyboard.press("ArrowRight");
    await expect(page.getByRole("tab", {exact: true, name: "Source"})).toBeFocused();
    expect(await page.locator(".as-markdown-source code").textContent()).toBe(csv);

    await open(published, "data/people.tsv");
    await expect(table.getByRole("cell")).toHaveText(["Ana", "A, B"]);

    await open(published, "data/config.json");
    const text = page.getByRole("region", {name: "File text"});
    await expect(text).toContainText("São Paulo");
    // A parsed number would lose its last digits.
    expect(await text.locator("code").textContent()).toBe(json);
    await open(published, "data/events.jsonl");
    await expect(text).toContainText('{"a":2}');
  });

  test("PRV-007-F: markup in a value stays text, and long, damaged, and undeclared files stay readable or give a download", async () => {
    const {page} = fixture;
    const markup = '<img src=x onerror="document.title=1">';
    const line = `${"x".repeat(98)},1\n`;
    const published = await publish([
      dataFile("markup.csv", "text/csv", `value,link\n"${markup.replaceAll('"', '""')}",javascript:alert(1)\n`),
      dataFile("long.csv", "text/csv", `name,count\n${line.repeat(12_000)}`),
      {bytes: Buffer.from("cidade;valor\nSão Paulo;1\n", "latin1"), mediaType: "text/csv", path: "latin.csv"},
      {bytes: Uint8Array.of(0x50, 0x4b, 0, 0, 1), mediaType: "text/csv", path: "binary.csv"},
      dataFile("empty.csv", "text/csv", ""),
      dataFile("undeclared.csv", "application/octet-stream", "a,b\n1,2\n"),
    ]);
    const table = page.getByRole("table");
    const alert = page.getByRole("alert");

    await open(published, "markup.csv");
    await expect(table.getByRole("cell")).toHaveText([markup, "javascript:alert(1)"]);
    await expect(table.locator("img, a")).toHaveCount(0);

    await open(published, "long.csv");
    await expect(page.getByText("only the first 1.0 MB of the file").first()).toBeVisible();
    await expect(table.locator("tbody tr")).toHaveCount(1_000);

    await open(published, "latin.csv");
    await expect(table.getByRole("cell")).toHaveText(["São Paulo", "1"]);
    await expect(page.getByText("This file is not UTF-8.").first()).toBeVisible();

    await open(published, "binary.csv");
    await expect(alert).toContainText("does not contain text");
    await expect(alert.getByRole("link", {name: "Download file"})).toBeVisible();
    await open(published, "empty.csv");
    await expect(page.getByRole("heading", {name: "Empty file"})).toBeVisible();
    await open(published, "undeclared.csv");
    await expect(page.getByRole("heading", {name: "Preview not supported"})).toBeVisible();
  });
});
