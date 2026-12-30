import {expect, test, type Page} from "@playwright/test";
import {z} from "zod";

import {currentReviewLink} from "../support/publishing.js";
import {type BrowserFixture, startBrowserFixture, stopBrowserFixture} from "./browser-fixture.js";
import {createThreadOverApi} from "./comment-api.js";
import {htmlFile, publishFiles} from "./review-files-fixture.js";

const bodies = ["Check the tide", "Add a date to the table", "Use a larger title"];

const startedSchema = z.array(z.object({
  from: z.string().optional(),
  milliseconds: z.number(),
  properties: z.array(z.string()),
  target: z.string(),
}));

const framesSchema = z.array(z.object({
  /** The layout of the list, without the motion. */
  height: z.number(),
  /** The layout place of the third comment. */
  top: z.number(),
}));

/** Open one artifact with three comments beside its page. */
async function openComments(fixture: BrowserFixture): Promise<void> {
  const {page} = fixture;
  const guide = await publishFiles(fixture, [htmlFile("index.html", "Guide")]);
  await bodies.reduce(async (done, body) => {
    await done;
    await createThreadOverApi(fixture, {
      artifactId: guide.artifact.id, body, idempotencyKey: crypto.randomUUID(), versionId: guide.version.id,
    });
  }, Promise.resolve());
  await page.addInitScript(`
    window.startedMotion = [];
    const animate = Element.prototype.animate;
    Element.prototype.animate = function (frames, options) {
      window.startedMotion.push({
        from: frames[0].transform,
        milliseconds: (options.delay ?? 0) + options.duration,
        properties: frames.flatMap((frame) => Object.keys(frame)),
        target: this.dataset.leaving ? "leaving" : this.dataset.comment ? "comment" : this.className,
      });
      return animate.call(this, frames, options);
    };
  `);
  const url = new URL(currentReviewLink(guide));
  url.searchParams.delete("view");
  await page.goto(url.href);
  await expect(page.getByRole("article")).toHaveCount(3);
}

/** Return the motion that code started and start a new record. */
async function takeStarted(page: Page): Promise<z.infer<typeof startedSchema>> {
  return startedSchema.parse(await page.evaluate("window.startedMotion.splice(0)"));
}

/**
 * Resolve the second of three comments and read the third in each frame, until
 * the comment is gone and no motion runs. A fixed time can end before the
 * answer of the server on a slow computer.
 */
async function resolveSecond(page: Page): Promise<z.infer<typeof framesSchema>> {
  return framesSchema.parse(await page.evaluate(`new Promise((resolve) => {
    const list = document.querySelector(".as-comment-list");
    const [, second, third] = list.children;
    const seen = [];
    const start = performance.now();
    function read() {
      seen.push({height: list.offsetHeight, top: third.offsetTop});
    }
    function next() {
      read();
      const ended = list.children.length === 2
        && list.getAnimations({subtree: true}).length === 0;
      if (ended || performance.now() - start > 10_000) resolve(seen);
      else requestAnimationFrame(next);
    }
    read();
    [...second.querySelectorAll("button")].find((button) => button.textContent === "Resolve").click();
    requestAnimationFrame(next);
  })`));
}

test("ADM-020-B: a resolved comment leaves, the others take its place, and the mark of the open tab slides", async ({browser}) => {
  const fixture = await startBrowserFixture(browser);
  const {page} = fixture;
  try {
    await page.setViewportSize({height: 900, width: 1440});
    await openComments(fixture);
    expect(await takeStarted(page)).toEqual([]);

    const cards = page.getByRole("article");
    const [first, second, third] = ["Use a larger title", "Add a date to the table", "Check the tide"]
      .map((text) => cards.filter({hasText: text}));
    if (first === undefined || second === undefined || third === undefined) throw new Error("Expected three comments.");
    const frames = await resolveSecond(page);
    // The list gets its new layout one time, and the third comment slides from its old place.
    expect(new Set(frames.map(({height}) => height)).size).toBe(2);
    expect(new Set(frames.map(({top}) => top)).size).toBe(2);
    const started = await takeStarted(page);
    const distance = (frames[0]?.top ?? 0) - (frames.at(-1)?.top ?? 0);
    expect(distance).toBeGreaterThan(0);
    expect(started.filter(({target}) => target === "comment").map(({from}) => from)).toEqual([`translateY(${distance}px)`]);
    expect(started.map(({target}) => target).toSorted()).toEqual(["as-comments__conversation", "comment", "leaving"]);
    await expect(page.locator(".as-comment-list > li")).toHaveCount(2);
    await expect(second).toHaveCount(0);
    await expect(third).toBeFocused();

    await page.getByRole("button", {name: "Undo"}).click();
    await expect(second).toBeFocused();
    await expect(cards).toHaveCount(3);
    await expect(second).toHaveCSS("opacity", "1");

    const comments = page.getByRole("tab", {name: /^Comments/u});
    const details = page.getByRole("tab", {name: "Details"});
    started.push(...await takeStarted(page));
    await details.click();
    await expect(details).toHaveAttribute("aria-selected", "true");
    await comments.click();
    await expect(comments).toHaveAttribute("aria-selected", "true");
    const marks = await takeStarted(page);
    expect(marks.map(({target}) => target)).toEqual(["as-tab", "as-tab"]);
    for (const {milliseconds, properties} of [...started, ...marks]) {
      expect(milliseconds).toBeLessThanOrEqual(220);
      for (const property of properties) expect(["opacity", "transform"]).toContain(property);
    }
  } finally {
    await stopBrowserFixture(fixture);
  }
});

test("ADM-020-F: a refused change, another filter, and less motion move no comment, and a quick Undo keeps one copy", async ({browser}) => {
  const fixture = await startBrowserFixture(browser);
  const {page} = fixture;
  try {
    await page.setViewportSize({height: 900, width: 1440});
    await openComments(fixture);
    const cards = page.getByRole("article");
    const second = cards.filter({hasText: "Add a date to the table"});

    const comment = "**/api/v1/artifacts/*/comments/*?*";
    await page.route(comment, (route) => route.request().method() === "PATCH"
      ? route.fulfill({json: {error: {code: "CONFLICT", message: "This conversation has changed."}}, status: 409})
      : route.continue());
    await second.getByRole("button", {name: "Resolve"}).click();
    await expect(page.getByRole("alert")).toContainText("This conversation has changed.");
    await expect(cards).toHaveCount(3);
    await page.unroute(comment);
    const filter = page.getByRole("combobox", {name: "Comment filter"});
    await filter.selectOption("resolved");
    await expect(cards).toHaveCount(0);
    await filter.selectOption("open");
    await expect(cards).toHaveCount(3);
    expect(await takeStarted(page)).toEqual([]);

    // Undo comes while the comment still leaves, and React draws later than the next frame.
    await page.evaluate(`{
      const post = MessagePort.prototype.postMessage;
      MessagePort.prototype.postMessage = function (...message) {
        setTimeout(() => post.apply(this, message), 60);
      };
    }`);
    await page.evaluate(`new Promise((resolve) => {
      const undo = () => [...document.querySelectorAll(".as-resolution button")][0];
      const card = document.querySelectorAll(".as-comment-list > li")[1];
      [...card.querySelectorAll("button")].find((button) => button.textContent === "Resolve").click();
      (function wait() {
        if (undo() === undefined) requestAnimationFrame(wait);
        else {
          const button = undo();
          button.focus();
          button.click();
          // Some versions of Chromium take the focus from the disabled button before the next frame callback.
          queueMicrotask(() => button.blur());
          resolve();
        }
      })();
    })`);
    await expect(second).toBeFocused();
    await expect(page.locator(".as-comment-list > li")).toHaveCount(3);
    await expect(second.getByRole("button", {name: "Resolve"})).toBeEnabled();

    await page.emulateMedia({reducedMotion: "reduce"});
    await takeStarted(page);
    await second.getByRole("button", {name: "Resolve"}).click();
    await expect(page.locator(".as-comment-list > li")).toHaveCount(2);
    await expect(page.getByRole("button", {name: "Undo"})).toBeVisible();
    await page.getByRole("tab", {name: "Details"}).click();
    await expect(page.getByRole("tabpanel", {name: "Details"})).toBeVisible();
    expect(await takeStarted(page)).toEqual([]);
  } finally {
    await stopBrowserFixture(fixture);
  }
});
