import {expect, test} from "@playwright/test";

import {currentReviewLink, exactReviewLink, publishNew, publishVersion} from "../support/publishing.js";
import {chooseInHeader, localLogin, startBrowserFixture, stopBrowserFixture} from "./browser-fixture.js";
import {createThreadOverApi} from "./comment-api.js";
import {htmlFile, publishFiles} from "./review-files-fixture.js";

const nestedPath = `field notes/estuaries/${"tidal-".repeat(16)}map 1.html`;

test("CMT-017-B CMT-017-F PRV-006-B AUTH-036-B: recipients open the shared file, current release and raw entry with the right access", async ({browser}) => {
  const fixture = await startBrowserFixture(browser);
  const {page, context, server} = fixture;
  try {
    const first = await publishFiles(fixture, [
      htmlFile("index.html", "Original entry"), htmlFile(nestedPath, "Nested first map"),
    ], {access: "public_link", mode: "interact"});
    const second = await publishFiles(fixture, [htmlFile("index.html", "Current entry")], {previous: first});
    await createThreadOverApi(fixture, {
      artifactId: first.artifact.id, body: "First version discussion", idempotencyKey: "share-prior-version-discussion",
      path: nestedPath, versionId: first.version.id,
    });
    const selected = new URL(exactReviewLink(first));
    selected.searchParams.delete("view");
    selected.searchParams.set("path", nestedPath);
    await context.grantPermissions(["clipboard-read", "clipboard-write"], {origin: server.baseUrl});
    await page.goto(selected.href);
    await page.getByRole("button", {name: "Share", exact: true}).click();
    const share = page.getByRole("dialog", {name: "Share artifact"});
    // The current version does not have this file, so the link opens the entry.
    await expect(share.getByText("You are viewing version 1. The link opens the current version, 2.")).toBeVisible();
    await share.getByRole("button", {name: "Advanced"}).click();
    const ready = share.getByRole("checkbox", {name: /Open ready to comment/u});
    await expect(ready).not.toBeChecked();
    await ready.check();
    const copied = async (name: string, expected: string): Promise<string> => {
      await share.getByRole("button", {exact: true, name}).click();
      await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(expected);
      return page.evaluate(() => navigator.clipboard.readText());
    };
    const current = new URL(first.links.artifact);
    current.searchParams.set("mode", "annotate");
    await copied("Copy link", current.href);
    const raw = await copied("Copy raw link", first.links.version);
    await share.getByRole("button", {name: "Review with an agent"}).click();
    const prompt = await share.getByRole("textbox", {name: "Review prompt"}).inputValue();
    expect(prompt).toContain(nestedPath);
    const review = /https?:\/\/\S+\/review\?\S+/u.exec(prompt)?.[0];
    if (review === undefined) throw new Error("The prompt has no address of the version.");
    expect(Object.fromEntries(new URL(review).searchParams)).toEqual({
      ...Object.fromEntries(new URL(exactReviewLink(first)).searchParams), mode: "annotate", path: nestedPath,
    });
    expect(prompt).toContain("Raw version access: authorized session required");
    expect(prompt).toContain("Latest release: v2, public link");
    expect(prompt).not.toContain(fixture.installation.apiToken);
    expect(prompt).not.toContain("bootstrap");
    await copied("Copy review prompt", prompt);
    await copied("Copy local connection command", "artifactserver connect");
    await share.getByRole("button", {name: "Back to Share"}).click();
    await expect(share.getByRole("button", {name: "Review with an agent"})).toBeFocused();
    await page.keyboard.press("Escape");

    const recipient = await context.newPage();
    await recipient.goto(review);
    const content = recipient.frameLocator(".as-artifact-frame").frameLocator("iframe");
    await expect(content.getByRole("heading", {name: "Nested first map"})).toBeVisible();
    await expect(recipient.getByRole("button", {name: "Add comment"})).toHaveAttribute("aria-pressed", "true");
    await recipient.getByRole("button", {name: /Comments/u}).click();
    await expect(recipient.getByText("First version discussion")).toBeVisible();
    // The one link opens the current version with comments, and only the page without a session.
    await recipient.goto(first.links.artifact);
    // Review writes the parameters again in its own order.
    const openAddress = sortedAddress(new URL(currentReviewLink(first)));
    await expect(recipient).toHaveURL((address) => sortedAddress(address) === openAddress);
    await expect(content.getByRole("heading", {name: "Current entry"})).toBeVisible();
    await expect(recipient.getByRole("button", {name: "Add comment"})).toBeVisible();
    const visitor = await browser.newPage();
    await visitor.goto(first.links.artifact);
    await expect(visitor).toHaveURL(second.links.version);
    await expect(visitor.getByRole("heading")).toHaveText("Current entry");
    await visitor.close();
    await recipient.goto(`${server.baseUrl}/review/${first.artifact.id}`);
    await expect(recipient).toHaveURL(second.links.version);
    expect((await recipient.goto(raw))?.status()).toBe(401);
    await expect(recipient.locator("body")).not.toContainText("Original entry");
    const [opened] = await Promise.all([
      context.waitForEvent("page"),
      chooseInHeader(page, "Open without the bar"),
    ]);
    await expect(opened.getByRole("heading")).toHaveText("Original entry");
    await recipient.goto(raw);
    await expect(recipient.getByRole("heading")).toHaveText("Original entry");
  } finally {
    await stopBrowserFixture(fixture);
  }
});

test("CMT-017-F PRV-006-B: clipboard denial on a narrow phone selects the complete address and preserves the requested mode", async ({browser}) => {
  const fixture = await startBrowserFixture(browser, {hasTouch: true});
  const {page, context, server} = fixture;
  try {
    const first = await publishFiles(fixture, [
      htmlFile("index.html", "Guide"), htmlFile(nestedPath, "Trail report"),
    ], {mode: "interact"});
    await context.grantPermissions([], {origin: server.baseUrl});
    await page.setViewportSize({width: 320, height: 568});
    const url = new URL(first.links.artifact);
    url.searchParams.set("path", nestedPath);
    await page.goto(url.href);
    const trigger = page.getByRole("button", {name: "Share", exact: true});
    await trigger.tap();
    const share = page.getByRole("dialog", {name: "Share artifact"});
    await expect(share).toBeInViewport({ratio: 0.99});
    await expect.poll(() => share.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
    await expect(share.getByText(`The link opens ${nestedPath}.`)).toBeVisible();
    await share.getByRole("button", {name: "Advanced"}).tap();
    await share.getByRole("checkbox", {name: /Open ready to comment/u}).check();
    url.searchParams.set("mode", "annotate");
    await share.getByRole("button", {exact: true, name: "Copy link"}).tap();
    await expect(share.getByRole("alert")).toContainText("Clipboard unavailable");
    const address = share.getByRole("textbox", {exact: true, name: "link"});
    await expect(address).toBeFocused();
    const chosen = await address.evaluate((field: HTMLInputElement) =>
      field.value.slice(field.selectionStart ?? 0, field.selectionEnd ?? 0));
    expect(Object.fromEntries(new URL(chosen).searchParams)).toEqual({mode: "annotate", path: nestedPath});
    expect(new URL(chosen).pathname).toBe(url.pathname);
    await page.keyboard.press("Escape");
    await expect(trigger).toBeFocused();
    await page.goto(chosen);
    await expect(page.getByRole("button", {name: "Add comment"})).toHaveAttribute("aria-pressed", "true");
    await trigger.tap();
    await share.getByRole("button", {name: "Advanced"}).tap();
    await expect(share.getByRole("checkbox", {name: /Open ready to comment/u})).toBeChecked();
    await context.grantPermissions(["clipboard-read", "clipboard-write"], {origin: server.baseUrl});
    await share.getByRole("button", {exact: true, name: "Copy link"}).tap();
    await expect(share.getByRole("button", {name: "Link copied"})).toBeVisible();
    await expect(share.getByRole("alert")).toHaveCount(0);
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(chosen);
  } finally {
    await stopBrowserFixture(fixture);
  }
});

test("AUTH-004-B AUTH-004-F CMT-017-F: access follows the release, recovers a real conflict and requires new consent", async ({browser}) => {
  const fixture = await startBrowserFixture(browser);
  const {page, server, installation} = fixture;
  try {
    const {body: first} = await publishNew(server, installation, {
      accessSetting: "account_required", content: "<h1>First</h1>", idempotencyKey: "share-conflict-first",
    });
    const next = async (versionId: string, content: string) =>
      (await publishVersion(server, installation, {
        artifactId: first.artifact.id, content: `<h1>${content}</h1>`,
        expectedCurrentVersionId: versionId, idempotencyKey: `share-conflict-${content}`,
      })).body;
    const second = await next(first.version.id, "Second");
    await localLogin(fixture);
    const url = new URL(exactReviewLink(first));
    url.searchParams.delete("view");
    await page.goto(url.href);
    await page.getByRole("button", {name: "Share", exact: true}).click();
    const share = page.getByRole("dialog", {name: "Share artifact"});
    const access = share.getByRole("combobox", {name: "Who can open it"});
    const save = share.getByRole("button", {name: "Save and copy link"});
    expect((await fetch(first.links.artifact)).status).toBe(401);
    // The person of the page can still open it, in Review.
    expect((await page.request.get(first.links.artifact)).url()).toContain("/review?");
    await expect(share.getByText(/You are viewing version 1/u)).toBeVisible();
    // A selection alone changes nothing.
    await access.selectOption("public_link");
    await expect(save).toBeVisible();
    await page.keyboard.press("Escape");
    expect((await fetch(first.links.artifact)).status).toBe(401);
    await page.getByRole("button", {name: "Share", exact: true}).click();
    await expect(access).toHaveValue("account_required");
    await access.selectOption("public_link");
    const third = await next(second.version.id, "Third");
    const artifactRoute = `**/api/v1/artifacts/${first.artifact.id}?projectId=*`;
    await page.route(artifactRoute, (route) => route.fulfill({
      status: 503, json: {error: {code: "TEMPORARILY_UNAVAILABLE", message: "Busy."}},
    }), {times: 1});
    const conflict = page.waitForResponse((response) =>
      response.request().method() === "PATCH" && response.url().includes("/access?"));
    await save.click();
    const response = await conflict;
    expect(response.status()).toBe(409);
    const warning = share.getByRole("alert");
    await expect(warning).toContainText("The current version could not be refreshed.");
    const message = await response.text();
    const conflictText = (await warning.locator("p").first().innerText()).trim();
    expect(conflictText).not.toBe("");
    expect(message).toContain(conflictText);
    await expect(access).toBeDisabled();
    await expect(share.getByRole("button", {name: "Copy link"})).toBeDisabled();
    await share.getByRole("button", {name: "Refresh"}).click();
    await expect(share.getByText(/The link opens the current version, 3/u)).toBeVisible();
    await expect(warning).toContainText(conflictText);
    await expect(access).toHaveValue("account_required");
    await expect(save).toHaveCount(0);
    expect((await fetch(first.links.artifact)).status).toBe(401);
    await access.selectOption("public_link");
    await save.click();
    // This test gives no permission for the clipboard, so only the save is certain.
    await expect(share.getByRole("paragraph").filter({hasText: /^Saved\.(?: Link copied\.)?$/u})).toBeVisible();
    await expect(access).toHaveValue("public_link");
    const redirect = await fetch(first.links.artifact, {redirect: "manual"});
    expect(redirect.status).toBe(302);
    expect(redirect.headers.get("location")).toBe(third.links.version);
    await access.selectOption("account_required");
    await expect(share.getByText(/cannot be recalled/u)).toBeVisible();
    await save.click();
    await expect(share.getByText(/Each person who enters this project/u)).toBeVisible();
    await expect.poll(async () => (await fetch(first.links.artifact)).status).toBe(401);
    // Share stays open until Review has the answer of the server.
    await expect(share.getByRole("button", {name: /^(?:Copy link|Link copied)$/u})).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page).toHaveURL(new RegExp(first.version.id, "u"));
    await page.getByRole("tab", {name: "Details"}).click();
    await expect(page.getByRole("button", {name: /^Version 3/u})).toHaveText(/Everyone sees this one/u);
  } finally {
    await stopBrowserFixture(fixture);
  }
});

test("CMT-017-B CMT-017-F: keyboard focus stays in Share until the user closes it", async ({browser}) => {
  const fixture = await startBrowserFixture(browser);
  const {page, server, installation} = fixture;
  try {
    const {body} = await publishNew(server, installation, {
      accessSetting: "account_required", content: "<h1>Keyboard review</h1>", idempotencyKey: "share-keyboard-modal",
    });
    await page.setViewportSize({width: 320, height: 640});
    await page.goto(body.links.review);
    const trigger = page.getByRole("button", {name: "Share", exact: true});
    await expect(trigger).toBeEnabled();
    await trigger.press("Enter");
    const share = page.getByRole("dialog", {name: "Share artifact"});
    const close = share.getByRole("button", {name: "Close Share"});
    const advanced = share.getByRole("button", {name: "Advanced"});
    await advanced.press("Tab");
    await expect(close).toBeFocused();
    await page.keyboard.press("Shift+Tab");
    await expect(advanced).toBeFocused();
    await advanced.press("Enter");
    const agents = share.getByRole("button", {name: "Review with an agent"});
    await agents.press("Tab");
    await expect(close).toBeFocused();
    await agents.press("Enter");
    await expect(share.getByRole("heading", {name: "Review with an agent"})).toBeFocused();
    await share.getByRole("button", {name: "Back to Share"}).press("Enter");
    await expect(agents).toBeFocused();
    await share.getByRole("combobox", {name: "Who can open it"}).selectOption("public_link");
    await expect(share.getByRole("button", {name: "Save and copy link"})).toBeEnabled();
    await page.keyboard.press("Escape");
    await expect(share).toHaveCount(0);
    await expect(trigger).toBeFocused();
    expect((await fetch(body.links.artifact)).status).toBe(401);

    await trigger.press("Enter");
    await close.press("Enter");
    await expect(share).toHaveCount(0);
    await expect(trigger).toBeFocused();
  } finally {
    await stopBrowserFixture(fixture);
  }
});

function sortedAddress(address: URL): string {
  const sorted = new URL(address);
  sorted.searchParams.sort();
  return sorted.href;
}
