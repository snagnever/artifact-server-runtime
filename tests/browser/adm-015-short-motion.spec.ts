import {expect, test, type Page} from "@playwright/test";
import {z} from "zod";

import {currentReviewLink} from "../support/publishing.js";
import {libraryOf, openAdvanced, openHeaderMenu, startBrowserFixture, stopBrowserFixture} from "./browser-fixture.js";
import {createThreadOverApi} from "./comment-api.js";
import {htmlFile, publishFiles} from "./review-files-fixture.js";

const motionSchema = z.array(z.object({
  milliseconds: z.number(),
  name: z.string(),
  properties: z.array(z.string()),
  target: z.string(),
}));

const slideSchema = z.array(z.object({
  opacity: z.number(),
  page: z.number(),
  panel: z.number(),
}));

function workspace(link: string): string {
  const url = new URL(link);
  url.searchParams.delete("view");
  return url.href;
}

/** Keep each animation and transition of Review that starts and has a duration. */
async function recordMotion(page: Page): Promise<void> {
  await page.addInitScript(`
    window.motionOfReview = [];
    for (const type of ["animationstart", "transitionrun"]) {
      document.addEventListener(type, (event) => {
        for (const animation of event.target.getAnimations()) {
          const name = animation.animationName ?? animation.transitionProperty;
          if (name !== (event.animationName ?? event.propertyName)) continue;
          const {duration, iterations} = animation.effect.getTiming();
          if (duration < 1 || iterations === Infinity) continue;
          window.motionOfReview.push({
            milliseconds: duration,
            name,
            properties: animation.effect.getKeyframes().flatMap((frame) => Object.keys(frame))
              .filter((key) => !["offset", "computedOffset", "easing", "composite"].includes(key)),
            target: String(event.target.className?.baseVal ?? event.target.className),
          });
        }
      }, true);
    }
  `);
}

/** Return the recorded motion and start a new record. */
async function takeMotion(page: Page): Promise<z.infer<typeof motionSchema>> {
  return motionSchema.parse(await page.evaluate("window.motionOfReview.splice(0)"));
}

/** Click a button that moves the comments and read the page and the panel in each frame. */
async function slideComments(page: Page, button: string): Promise<z.infer<typeof slideSchema>> {
  return slideSchema.parse(await page.evaluate(`new Promise((resolve) => {
    const panel = document.querySelector(".as-focus-comments");
    const frame = document.querySelector(".as-artifact-frame");
    const seen = [];
    const start = performance.now();
    function read() {
      seen.push({
        opacity: Number(getComputedStyle(panel).opacity),
        page: Math.round(frame.getBoundingClientRect().right),
        panel: Math.round(panel.getBoundingClientRect().left),
      });
      if (performance.now() - start < 500) requestAnimationFrame(read);
      else resolve(seen);
    }
    document.querySelector("${button}").click();
    requestAnimationFrame(read);
  })`));
}

test("ADM-015-B: what appears in Review moves for a short time without a new size in each frame", async ({browser}) => {
  const fixture = await startBrowserFixture(browser);
  const {page} = fixture;
  try {
    await page.setViewportSize({height: 900, width: 1440});
    await recordMotion(page);
    const guide = await publishFiles(fixture, [htmlFile("index.html", "Guide")]);
    await page.goto(workspace(currentReviewLink(guide)));
    await expect(page.locator(".as-artifact-frame")).toHaveAttribute("data-opened", "true");
    await expect(page.getByRole("tab", {name: "Details"})).toBeVisible();
    const seen = await takeMotion(page);
    expect(seen.map(({target}) => target)).toContain("as-artifact-frame");

    await page.getByRole("tab", {name: "Details"}).click();
    const details = page.getByRole("tabpanel", {name: "Details"});
    await openAdvanced(details);
    await details.getByRole("button", {name: "Delete artifact"}).click();
    const dialog = page.getByRole("dialog", {name: /^Delete/u});
    // A dialog that closes before its first frame has no motion.
    await expect.poll(async () => {
      seen.push(...await takeMotion(page));
      return seen.map(({target}) => target);
    }).toContain("as-confirm-dialog");
    await dialog.getByRole("button", {name: "Cancel"}).click();
    await expect(dialog).toHaveCount(0);
    await openHeaderMenu(page);
    await expect.poll(async () => {
      seen.push(...await takeMotion(page));
      return seen.map(({target}) => target);
    }).toContain("as-focus-options__menu");
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog", {name: "Viewer options"})).toHaveCount(0);

    seen.push(...await takeMotion(page));
    const targets = seen.map(({target}) => target);
    expect(targets).toEqual(expect.arrayContaining([
      "as-advanced__content", "as-confirm-dialog", "as-confirm-dialog__backdrop", "as-focus-options__menu",
    ]));
    const appearing = seen.filter(({target}) => target.startsWith("as-") && !target.includes("button"));
    for (const {milliseconds, properties} of appearing) {
      expect(milliseconds).toBeLessThanOrEqual(220);
      for (const property of properties) {
        expect(["backgroundColor", "opacity", "rotate", "transform"]).toContain(property);
      }
    }

    // Under 1,180 pixels the comments cover no frame, and no empty area shows beside the page.
    await createThreadOverApi(fixture, {
      artifactId: guide.artifact.id, body: "Add a map.", idempotencyKey: crypto.randomUUID(), versionId: guide.version.id,
    });
    await page.setViewportSize({height: 900, width: 1160});
    await page.goto(currentReviewLink(guide));
    await expect(page.locator(".as-artifact-frame")).toHaveAttribute("data-opened", "true");
    const comments = page.getByRole("button", {name: "Comments 1 open"});
    await comments.click();
    const opening = await slideComments(page, "[aria-label='Open the comments panel']");
    expect(opening.filter(({page: right, panel}) => right < panel)).toEqual([]);
    expect(new Set(opening.map(({page: right}) => right)).size).toBe(2);
    expect(opening.at(-1)?.page).toBe(opening.at(-1)?.panel);
    await expect(comments).toHaveAttribute("aria-expanded", "true");
    const closing = await slideComments(page, "[aria-label='Close comments']");
    expect(closing.filter(({opacity, panel}) => opacity < 1 && panel < 1160)).toEqual([]);
    expect(closing.some(({panel}) => panel > 810 && panel < 1150)).toBe(true);
    expect(closing.at(-1)).toEqual({opacity: 0, page: 1160, panel: 1160});

    // A drawer leaves by its side and gives the focus back.
    await page.setViewportSize({height: 900, width: 900});
    await page.goto(workspace(currentReviewLink(guide)));
    const open = page.getByRole("button", {name: "Open inspector"});
    await open.click();
    await expect(page.getByRole("tab", {name: /^Comments/u})).toBeFocused();
    await takeMotion(page);
    await page.keyboard.press("Escape");
    await expect(open).toBeFocused();
    await expect(page.locator(".as-inspector")).toHaveCount(0);
    expect((await takeMotion(page)).map(({name}) => name)).toEqual(
      expect.arrayContaining(["as-drawer-out", "as-fade-out"]),
    );
  } finally {
    await stopBrowserFixture(fixture);
  }
});

test("ADM-015-F: with less motion each control has its result and nothing moves, and a drawer that opens again stays", async ({browser}) => {
  const fixture = await startBrowserFixture(browser);
  const {page} = fixture;
  try {
    const guide = await publishFiles(fixture, [htmlFile("index.html", "Guide")]);
    await page.setViewportSize({height: 900, width: 900});
    await page.goto(workspace(currentReviewLink(guide)));
    const open = page.getByRole("button", {name: "Open inspector"});
    const comments = page.getByRole("tab", {name: /^Comments/u});
    await open.click();
    await expect(comments).toBeFocused();
    // Close and open in one task, before the drawer leaves.
    await page.evaluate(`(() => {
      document.querySelector("[aria-label='Close inspector']").click();
      setTimeout(() => document.querySelector("[data-open-panel='inspector']").click(), 40);
    })()`);
    await expect(comments).toBeFocused();
    await page.waitForTimeout(300);
    await expect(comments).toBeFocused();
    await page.getByRole("tab", {name: "Details"}).click();
    await expect(page.getByRole("tabpanel", {name: "Details"})).toBeVisible();

    // The library that a phone shows first is in its place from the start.
    await recordMotion(page);
    await page.setViewportSize({height: 800, width: 390});
    await page.goto(`${fixture.server.baseUrl}/review?project=prj_default`);
    await expect(libraryOf(page)).toBeVisible();
    await page.waitForTimeout(300);
    expect((await takeMotion(page)).filter(({name}) => name.startsWith("as-drawer"))).toEqual([]);

    await page.setViewportSize({height: 900, width: 900});
    await page.goto(workspace(currentReviewLink(guide)));
    await page.emulateMedia({reducedMotion: "reduce"});
    await page.reload();
    await open.click();
    await page.getByRole("tab", {name: "Details"}).click();
    const details = page.getByRole("tabpanel", {name: "Details"});
    await openAdvanced(details);
    await details.getByRole("button", {name: "Delete artifact"}).click();
    await page.getByRole("dialog", {name: /^Delete/u}).getByRole("button", {name: "Cancel"}).click();
    await expect(page.getByRole("dialog", {name: /^Delete/u})).toHaveCount(0);
    await page.getByRole("button", {name: "Close inspector"}).click();
    await expect(page.locator(".as-inspector")).toHaveCount(0);
    await openHeaderMenu(page);
    await expect(page.getByRole("dialog", {name: "Viewer options"})).toBeVisible();
    expect(await takeMotion(page)).toEqual([]);
  } finally {
    await stopBrowserFixture(fixture);
  }
});
