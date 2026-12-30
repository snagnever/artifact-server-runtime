import {mkdtemp, rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import path from "node:path";
import {crc32, deflateSync} from "node:zlib";

import {type BrowserContext, chromium, expect, type Page, test} from "@playwright/test";
import {z} from "zod";

import type {PublishResponse} from "../support/publishing.js";
import {
  type BrowserFixture,
  startBrowserFixture,
  stopBrowserFixture,
} from "./browser-fixture.js";
import {htmlPage, PageDataFixture, previewOf} from "./page-data-fixture.js";

const manifestSchema = z.object({
  icons: z.array(z.object({sizes: z.string(), src: z.string(), type: z.string()})),
  id: z.string(),
  name: z.string(),
  scope: z.string(),
  start_url: z.string(),
}).loose();
const installabilitySchema = z.object({
  installabilityErrors: z.array(z.object({errorId: z.string()}).loose()),
}).loose();

/** Open the window of one artifact and wait until its page is there. */
async function openWindow(
  page: Page,
  fixture: BrowserFixture,
  {artifact}: PublishResponse,
): Promise<void> {
  await page.goto(`${fixture.server.baseUrl}/app/${artifact.id}?project=${artifact.projectId}`);
}

async function installabilityErrors(page: Page): Promise<string[]> {
  const session = await page.context().newCDPSession(page);
  try {
    const answer = await session.send("Page.getInstallabilityErrors");
    return installabilitySchema.parse(answer).installabilityErrors.map(({errorId}) => errorId);
  } finally {
    await session.detach();
  }
}

test.describe("An artifact as an application of the browser", () => {
  let fixture: BrowserFixture;
  let pages: PageDataFixture;
  let profile: string;
  let installed: BrowserContext;

  test.beforeEach(async ({browser}) => {
    fixture = await startBrowserFixture(browser);
    pages = await PageDataFixture.start(fixture);
    // Chromium installs no application in a private window or in its small
    // headless shell. The complete browser with a profile can do it.
    profile = await mkdtemp(path.join(tmpdir(), "artifact-application-"));
    installed = await chromium.launchPersistentContext(profile, {channel: "chromium"});
  });

  test.afterEach(async () => {
    await installed.close();
    await rm(profile, {force: true, recursive: true});
    await stopBrowserFixture(fixture);
  });

  /** The browser offers to install the artifact with its own name and address. */
  async function expectOffer(tab: Page, published: PublishResponse, heading: string) {
    await openWindow(tab, fixture, published);
    await expect(previewOf(tab).locator("h1")).toHaveText(heading);
    const link = tab.locator('link[rel="manifest"]');
    await expect(link).toHaveAttribute("crossorigin", "use-credentials");
    const manifest = manifestSchema.parse(await tab.evaluate(async () => {
      const address = document.querySelector<HTMLLinkElement>('link[rel="manifest"]')?.href;
      return (await fetch(address ?? "")).json();
    }));
    const address = `/app/${published.artifact.id}`;
    expect(manifest).toMatchObject({id: address, name: published.artifact.name, scope: address});
    expect(await installabilityErrors(tab)).toEqual([]);
    await tab.getByRole("button", {name: "More"}).click();
    await expect(tab.getByRole("button", {name: "Install as an app"})).toBeVisible();
    await expect(tab.getByRole("button", {name: "All artifacts"})).toHaveCount(0);
    await tab.keyboard.press("Escape");
    await expect(tab).toHaveURL(new RegExp(`${address}\\?project=`, "u"));
  }

  /** Install the artifact, and open its window as the operating system does. */
  async function installAndOpen(tab: Page, published: PublishResponse, heading: string) {
    await openWindow(tab, fixture, published);
    await tab.getByRole("button", {name: "More"}).click();
    await expect(tab.getByRole("button", {name: "Install as an app"})).toBeVisible();
    const devtools = await installed.newCDPSession(tab);
    const manifestId = new URL(
      `/app/${published.artifact.id}`,
      fixture.server.baseUrl,
    ).toString();
    await devtools.send("PWA.install", {manifestId});
    // The installation dialog of a person selects the window. This one does not.
    await devtools.send("PWA.changeAppUserSettings", {displayMode: "standalone", manifestId});
    const opened = installed.waitForEvent("page");
    await devtools.send("PWA.launch", {manifestId});
    const application = await opened;
    await expect(previewOf(application).locator("h1")).toHaveText(heading);
    expect(await application.evaluate(() =>
      window.matchMedia("(display-mode: standalone)").matches
    )).toBe(true);
    await expect(application.getByRole("button", {name: "Install as an app"})).toHaveCount(0);
    // The controls of Review start hidden, and the person can show them.
    const controls = application.getByRole("toolbar", {name: "Artifact viewer controls"});
    await expect(controls).toHaveCount(0);
    await application.getByRole("button", {name: "Show viewer controls"}).click();
    await expect(controls).toBeVisible();
    await application.close();
  }

  test("RTM-025-B: Chromium installs two artifacts as two applications, and each one opens its own page", async () => {
    await pages.signIn("Ada", "ada@example.test", installed);
    const poll = await pages.publish([
      htmlPage("index.html", "<title>Poll</title><h1>Poll page</h1>"),
      {bytes: squarePng(192), mediaType: "image/png", path: "app-icon.png"},
    ]);
    const notes = await pages.publish([
      htmlPage("index.html", "<title>Notes</title><h1>Notes page</h1>"),
    ], null);
    const tab = await installed.newPage();

    await expectOffer(tab, poll, "Poll page");
    await expectOffer(tab, notes, "Notes page");
    await installAndOpen(tab, poll, "Poll page");
    await installAndOpen(tab, notes, "Notes page");
  });

  test("RTM-025-F: a person without access gets no manifest or icon, Review offers no installation, and a removed artifact opens no page", async () => {
    const page = await installed.newPage();
    const secret = await pages.publish([
      htmlPage("index.html", "<title>Plan</title><h1>Secret page</h1>"),
    ], null);
    const {baseUrl} = fixture.server;
    const {id, projectId} = secret.artifact;
    const route = `${baseUrl}/api/v1/artifacts/${id}`;
    const answers = async (): Promise<number[]> => Promise.all(
      ["manifest", "icon.svg", "icon.png"].map(async (file) => {
        const response = await installed.request.get(
          `${route}/application/${file}?projectId=${projectId}`,
        );
        expect(await response.text()).not.toContain(secret.artifact.name);
        return response.status();
      }),
    );

    expect(await answers()).toEqual([401, 401, 401]);
    // A local installation signs the browser in as its owner. Refuse that, as an
    // installation with accounts does.
    await page.route("**/auth/local-owner", (request) => request.fulfill({status: 401}));
    await openWindow(page, fixture, secret);
    await expect(page.getByRole("heading", {name: "This page is only for invited people"})).toBeVisible();
    await expect(page.locator('link[rel="manifest"]')).toHaveCount(0);

    await pages.signIn("Ben", "ben@example.test", installed);
    const restricted = await pages.client.api(
      pages.client.administrator,
      "PATCH",
      `/api/v1/artifacts/${id}/access`,
      {accessSetting: "restricted", expectedCurrentVersionId: secret.version.id},
    );
    expect(restricted.status).toBe(200);
    expect(await answers()).toEqual([404, 404, 404]);
    await openWindow(page, fixture, secret);
    await expect(page.getByRole("heading", {name: "Content unavailable"})).toBeVisible();
    await expect(page.locator('link[rel="manifest"]')).toHaveCount(0);
    await expect(page.getByRole("button", {name: "Choose another artifact"})).toHaveCount(0);

    const removed = await pages.publish([
      htmlPage("index.html", "<title>Old</title><h1>Old page</h1>"),
    ], null);
    await page.goto(
      `${baseUrl}/review?project=${removed.artifact.projectId}&artifact=${removed.artifact.id}`,
    );
    await expect(previewOf(page).locator("h1")).toHaveText("Old page");
    await expect(page.locator('link[rel="manifest"]')).toHaveCount(0);
    expect(await installabilityErrors(page)).not.toEqual([]);

    await openWindow(page, fixture, removed);
    await expect(previewOf(page).locator("h1")).toHaveText("Old page");
    const deletion = await pages.client.api(
      pages.client.administrator,
      "DELETE",
      `/api/v1/artifacts/${removed.artifact.id}`,
      {expectedCurrentVersionId: removed.version.id},
    );
    expect(deletion.status).toBe(200);
    await page.reload();
    await expect(page.getByRole("heading", {name: "Content unavailable"})).toBeVisible();
    await expect(previewOf(page).locator("h1")).toHaveCount(0);
  });
});

/** Make a square PNG image of one color. */
function squarePng(side: number): Uint8Array<ArrayBuffer> {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(side, 0);
  header.writeUInt32BE(side, 4);
  header.set([8, 2], 8);
  const rows = Buffer.alloc(side * (1 + side * 3), 90);
  for (let row = 0; row < side; row += 1) rows[row * (1 + side * 3)] = 0;
  return Uint8Array.from(Buffer.concat([
    Buffer.from("89504e470d0a1a0a", "hex"),
    pngChunk("IHDR", header),
    pngChunk("IDAT", deflateSync(rows)),
    pngChunk("IEND", Buffer.alloc(0)),
  ]));
}

function pngChunk(type: string, data: Buffer): Buffer {
  const content = Buffer.concat([Buffer.from(type), data]);
  const chunk = Buffer.alloc(content.byteLength + 8);
  chunk.writeUInt32BE(data.byteLength, 0);
  chunk.set(content, 4);
  chunk.writeUInt32BE(crc32(content), content.byteLength + 4);
  return chunk;
}
