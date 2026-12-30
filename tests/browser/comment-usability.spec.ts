import {AxeBuilder} from "@axe-core/playwright";
import {type Browser, expect, type Page, test} from "@playwright/test";

import {currentReviewLink, type PublishResponse} from "../support/publishing.js";
import {
  type BrowserFixture,
  showFrame,
  signInMember,
  startBrowserFixture,
  stopBrowserFixture,
} from "./browser-fixture.js";
import {listThreadsOverApi} from "./comment-api.js";
import {htmlPage, PageDataFixture} from "./page-data-fixture.js";

const guide = `<title>Plan</title>
  <style>body { margin: 48px; } p, li { width: 420px; }</style>
  <h1 id="title">Launch plan</h1>
  <p id="intro">The team starts in <a href="#dates">March</a> with <b>two</b> people.</p>
  <p hidden>Hidden text</p>
  <div style="visibility: hidden">Text without a picture</div>
  <ul><li id="first">Design</li><li id="second">Tests</li></ul>
  <svg id="shape" width="60" height="60" role="img"><circle cx="30" cy="30" r="24"></circle></svg>
  <div style="height: 1600px"></div>
  <p id="end">The end of the plan</p>`;

const barOf = (page: Page) => page.getByRole("toolbar", {name: "Artifact viewer controls"});
const pageOf = (page: Page) => page.frameLocator(".as-artifact-frame").frameLocator("iframe");
const hintOf = (page: Page) => page.locator(".as-passage-hint");
const labelOf = (page: Page) => pageOf(page).locator("[data-plannotator-pinpoint-label]");
const focused = (page: Page) => pageOf(page).locator(":focus");
const mentionsButton = (page: Page) =>
  page.getByRole("button", {name: /^Mentions and replies/u});

const noViolations = async (page: Page, part: string) => {
  const {violations} = await new AxeBuilder({page}).include(part)
    .withTags(["wcag2a", "wcag2aa", "wcag22aa"]).analyze();
  expect(violations).toEqual([]);
};

test.describe("Comments without obstacles", () => {
  const minute = 60_000;
  let fixture: BrowserFixture;
  let pages: PageDataFixture;
  let plan: PublishResponse;
  /** How long before the real time the server is. */
  let ago = 0;

  const prepare = async (browser: Browser, locale = "en-US") => {
    ago = 0;
    fixture = await startBrowserFixture(browser, {clock: {now: () => new Date(Date.now() - ago)}, locale});
    pages = await PageDataFixture.start(fixture);
    plan = await pages.publish([htmlPage("index.html", guide)], null);
  };
  const address = () =>
    `${fixture.server.baseUrl}/review?project=${plan.artifact.projectId}&artifact=${plan.artifact.id}`;
  const admit = async (name: string, email: string) => {
    const {memberId} = await pages.client.member(name, email);
    if (memberId === null) throw new Error("The member has no ID.");
    return memberId;
  };
  const openPlan = async () => {
    const {page} = fixture;
    await page.goto(currentReviewLink(plan));
    await expect(pageOf(page).locator("#title")).toBeVisible();
    return page;
  };

  test.afterEach(() => stopBrowserFixture(fixture));

  test("CMT-026-B: a person comments on a passage with the keyboard only, and the focus returns to that passage", async ({browser}) => {
    await prepare(browser);
    const page = await openPlan();
    const field = page.getByRole("textbox", {name: "Comment on selection"});
    await barOf(page).getByRole("button", {name: "Add comment"}).focus();
    await page.keyboard.press("Enter");
    await expect(hintOf(page)).toHaveText(
      "Press Tab to choose a passage and Enter to comment on it. Press Escape to use the page.",
    );
    await expect(focused(page)).toHaveAttribute("id", "title");
    await expect(labelOf(page)).toHaveText("Heading");
    await page.keyboard.press("Tab");
    await expect(focused(page)).toHaveAttribute("id", "intro");
    await expect(labelOf(page)).toHaveText("Paragraph");
    const outline = await pageOf(page).locator("[data-plannotator-pinpoint-box]").boundingBox();
    const intro = await pageOf(page).locator("#intro").boundingBox();
    expect(outline?.y).toBeCloseTo(intro?.y ?? 0, 0);
    expect(outline?.height).toBeCloseTo(intro?.height ?? 0, 0);

    // The hidden texts are not passages, and an illustration is one.
    for (const [key, id] of [
      ["ArrowDown", "first"], ["ArrowDown", "second"], ["Tab", "shape"], ["Tab", "end"],
      ["Home", "title"], ["End", "end"], ["ArrowUp", "shape"], ["Shift+Tab", "second"],
    ] as const) {
      // eslint-disable-next-line no-await-in-loop
      await page.keyboard.press(key);
      // eslint-disable-next-line no-await-in-loop
      await expect(focused(page)).toHaveAttribute("id", id);
    }
    await expect(pageOf(page).locator("#second")).toBeInViewport({ratio: 1});
    await page.keyboard.press("Enter");
    await expect(field).toBeFocused();
    await expect(hintOf(page)).toHaveCount(0);
    await page.keyboard.type("Who does the tests?");
    await page.keyboard.press("Control+Enter");
    await expect(field).toHaveCount(0);
    await expect(focused(page)).toHaveAttribute("id", "second");
    expect(await listThreadsOverApi(fixture, plan.artifact.id)).toMatchObject([
      {anchor: {htmlAnchor: {tagName: "li"}, originalText: "Tests"}, body: "Who does the tests?"},
    ]);

    // Without a comment the focus also returns.
    await page.keyboard.press("ArrowUp");
    await page.keyboard.press("Enter");
    await expect(field).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(field).toHaveCount(0);
    await expect(focused(page)).toHaveAttribute("id", "first");
    expect(await listThreadsOverApi(fixture, plan.artifact.id)).toHaveLength(1);
  });

  test("CMT-026-F: Tab keeps its usual function outside Comment mode, and after the last passage", async ({browser}) => {
    await prepare(browser);
    const page = await openPlan();
    const add = barOf(page).getByRole("button", {name: "Add comment"});
    const link = pageOf(page).getByRole("link", {name: "March"});
    const chosen = pageOf(page).locator("[data-as-passage]:focus");
    const toggle = async (pressed: "false" | "true") => {
      await add.focus();
      await page.keyboard.press("Enter");
      await expect(add).toHaveAttribute("aria-pressed", pressed);
      // The keys go to the page only after the focus is there.
      if (pressed === "true") await expect(chosen).toHaveCount(1);
    };
    await link.focus();
    await expect(link).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/#dates$/u);

    await add.focus();
    await page.keyboard.press("Space");
    await expect(chosen).toHaveCount(1);
    await page.keyboard.press("End");
    await expect(focused(page)).toHaveAttribute("id", "end");
    // The page is the last part of the window, so the browser moves the focus. Some
    // versions of Chromium go out of the window, and others go to the first link.
    await page.keyboard.press("Tab");
    await expect(chosen).toHaveCount(0);
    await expect(labelOf(page)).toBeHidden();

    await toggle("false");
    await toggle("true");
    await page.keyboard.press("Home");
    await expect(focused(page)).toHaveAttribute("id", "title");
    await page.keyboard.press("Shift+Tab");
    await expect(barOf(page).getByRole("button", {name: "More"})).toBeFocused();

    // Escape gives the page back, and Tab goes to its link again.
    await toggle("false");
    await toggle("true");
    await page.keyboard.press("Home");
    await expect(focused(page)).toHaveAttribute("id", "title");
    await page.keyboard.press("Escape");
    await expect(add).toHaveAttribute("aria-pressed", "false");
    await expect(labelOf(page)).toBeHidden();
    await page.keyboard.press("Tab");
    await expect(link).toBeFocused();
    await expect(pageOf(page).locator("[data-as-passage]")).toHaveCount(0);
    await expect(pageOf(page).locator("#title")).not.toHaveAttribute("tabindex");
  });

  test("CMT-027-B: Comment says what to do on the page, and the name of the element is in the language of the person", async ({browser}) => {
    await prepare(browser, "pt-BR");
    const page = await openPlan();
    const bar = page.getByRole("toolbar");
    await expect(hintOf(page)).toHaveCount(0);
    await bar.getByRole("button", {name: "Comentar"}).click();
    await expect(hintOf(page)).toHaveText("Clique no trecho que você quer comentar.");
    await noViolations(page, ".as-passage-hint");
    const hint = await hintOf(page).boundingBox();
    const place = await bar.boundingBox();
    expect((hint?.y ?? 0) + (hint?.height ?? 0)).toBeLessThan(place?.y ?? 0);
    await pageOf(page).locator("#intro").hover({position: {x: 4, y: 4}});
    await expect(labelOf(page)).toHaveText("Parágrafo");
    await pageOf(page).locator("#shape").hover();
    await expect(labelOf(page)).toHaveText("Ilustração");
    await pageOf(page).locator("#shape").click();
    await expect(page.getByRole("list", {name: "Locais selecionados"})).toHaveText("Ilustração");
    await expect(hintOf(page)).toHaveCount(0);
    await page.getByRole("textbox").fill("Outra forma.");
    await page.getByRole("button", {name: "Publicar comentário"}).click();
    // The stored text is the same in each language.
    await expect.poll(() => listThreadsOverApi(fixture, plan.artifact.id)).toMatchObject([
      {anchor: {originalText: "[element: Illustration]"}},
    ]);
  });

  test("CMT-027-F: the hint never covers the click, and it does not stay after Comment mode", async ({browser}) => {
    await prepare(browser);
    const page = await openPlan();
    const add = barOf(page).getByRole("button", {name: "Add comment"});
    await add.click();
    await expect(hintOf(page)).toHaveText("Click the passage that you want to comment on.");
    await expect(hintOf(page)).toHaveCSS("pointer-events", "none");
    await page.keyboard.press("Escape");
    await expect(add).toHaveAttribute("aria-pressed", "false");
    await expect(hintOf(page)).toHaveCount(0);
    await showFrame(page);
    await page.locator(".as-preview-header").getByRole("button", {name: "Add comment"}).click();
    await expect(hintOf(page)).toBeVisible();
    await expect(hintOf(page)).toBeInViewport({ratio: 1});
  });

  test("CMT-029-B: the author of a mention reads who gets a notice, before and after the comment is posted", async ({browser}) => {
    await prepare(browser);
    const {page} = fixture;
    const ada = await admit("Ada Lima", "ada@example.test");
    const ben = await admit("Ben Costa", "ben@example.test");
    await admit("Carla Dias", "carla@example.test");
    await signInMember(fixture, ada);
    await page.goto(address());
    const panel = page.getByRole("complementary", {name: "Artifact inspector"});
    await panel.getByRole("button", {name: "Add a comment"}).click();
    const field = page.getByRole("textbox", {name: "Add a comment"});
    const options = page.getByRole("listbox", {name: "People and agents"}).getByRole("option");
    await expect(field).toHaveAttribute("placeholder", "Describe what should change and why.");
    await field.pressSequentially("Is this right, @be");
    await expect(options).toHaveCount(1);
    await field.press("Tab");
    await expect(panel.getByText("Ben Costa will get a notice.")).toBeVisible();
    await field.pressSequentially("and @carl");
    await expect(options).toHaveCount(1);
    await field.press("Tab");
    await expect(panel.getByText("Ben Costa and Carla Dias will get a notice.")).toBeVisible();
    await field.press("Control+Enter");
    const comment = panel.getByRole("article").filter({hasText: "Is this right"});
    await expect(comment.locator(".as-mention-notice")).toHaveText("Ben Costa and Carla Dias got a notice.");
    await noViolations(page, ".as-comment-list");
    await comment.getByRole("button", {exact: true, name: "Reply"}).click();
    await expect(comment.getByRole("textbox", {exact: true, name: "Reply"}))
      .toHaveAttribute("placeholder", "Write your reply.");

    // Only the author needs the confirmation.
    await signInMember(fixture, ben);
    await page.reload();
    await expect(comment.locator(".as-mention").first()).toBeVisible();
    await expect(comment.locator(".as-mention-notice")).toHaveCount(0);
  });

  test("CMT-029-F: an edit does not promise a second notice, and a mention of an agent promises none", async ({browser}) => {
    await prepare(browser);
    const {page} = fixture;
    const ada = await admit("Ada Lima", "ada@example.test");
    await admit("Ben Costa", "ben@example.test");
    await signInMember(fixture, ada);
    await page.goto(address());
    const panel = page.getByRole("complementary", {name: "Artifact inspector"});
    await panel.getByRole("button", {name: "Add a comment"}).click();
    await page.getByRole("textbox", {name: "Add a comment"}).fill("@claude, check the date.");
    await expect(panel.getByText("Mentions @claude.")).toBeVisible();
    await expect(panel.getByText("will get a notice")).toHaveCount(0);
    await page.getByRole("button", {name: "Post comment"}).click();
    const comment = panel.getByRole("article").filter({hasText: "check the date"});
    await expect(comment.getByRole("list", {name: "Mentioned agents"})).toBeVisible();
    await expect(comment.locator(".as-mention-notice")).toHaveCount(0);

    await comment.getByRole("button", {exact: true, name: "Reply"}).click();
    await comment.getByRole("textbox", {exact: true, name: "Reply"}).fill("@Ben Costa, is it March?");
    await comment.getByRole("button", {name: "Post reply"}).click();
    await expect(comment.locator(".as-mention-notice")).toHaveText("Ben Costa got a notice.");
    await comment.getByRole("button", {name: "Actions for reply by Ada Lima"}).click();
    await page.getByRole("menuitem", {name: "Edit reply"}).click();
    const edit = comment.getByRole("textbox", {name: "Edit reply"});
    await expect(edit).toHaveAttribute("placeholder", "Write your reply.");
    await edit.fill("@Ben Costa and @claude, is it April?");
    await expect(comment.getByText("Mentions @claude.")).toBeVisible();
    await expect(comment.getByText("will get a notice")).toHaveCount(0);
    await comment.getByRole("button", {name: "Save reply"}).click();
    await expect(comment.locator(".as-mention-notice")).toHaveText("Ben Costa got a notice.");
  });

  test("CMT-028-B: the author of a comment sees a reply in the bell and opens the conversation from it", async ({browser}) => {
    await prepare(browser);
    const {page} = fixture;
    const ada = await admit("Ada Lima", "ada@example.test");
    const ben = await admit("Ben Costa", "ben@example.test");
    const panel = page.getByRole("complementary", {name: "Artifact inspector"});
    const comment = panel.getByRole("article").filter({hasText: "Is the date final?"});
    await signInMember(fixture, ada);
    await page.goto(address());
    await panel.getByRole("button", {name: "Add a comment"}).click();
    await page.getByRole("textbox", {name: "Add a comment"}).fill("Is the date final?");
    await page.getByRole("button", {name: "Post comment"}).click();
    await expect(comment).toBeVisible();

    await signInMember(fixture, ben);
    await page.reload();
    await comment.getByRole("button", {exact: true, name: "Reply"}).click();
    await comment.getByRole("textbox", {exact: true, name: "Reply"}).fill("Yes, March 3.");
    await comment.getByRole("button", {name: "Post reply"}).click();
    await expect(comment.locator(".as-comment-replies")).toContainText("Yes, March 3.");

    await signInMember(fixture, ada);
    await page.goto(`${fixture.server.baseUrl}/review?project=${plan.artifact.projectId}`);
    await expect(mentionsButton(page)).toHaveAccessibleName("Mentions and replies, 1 unread");
    await mentionsButton(page).click();
    const list = page.getByRole("dialog", {name: "Mentions and replies"});
    await expect(list.getByRole("listitem")).toContainText(/Ben Costa replied to you in .*Yes, March 3\./u);
    await noViolations(page, ".as-own-mentions");
    await list.getByRole("button", {name: /Yes, March 3/u}).click();
    await expect(comment).toHaveAttribute("aria-current", "true");
    await expect(mentionsButton(page)).toHaveAccessibleName("Mentions and replies");
  });

  test("CMT-030-B: the list and the bar count the same open comments, and a comment keeps the time when the person wrote it", async ({browser}) => {
    await prepare(browser);
    const page = await openPlan();
    await showFrame(page);
    const row = page.getByRole("complementary", {name: "Artifact catalog"})
      .getByRole("button", {name: /across versions/u});
    const panel = page.getByRole("complementary", {name: "Artifact inspector"});
    const post = async (body: string) => {
      await panel.getByRole("button", {name: "Add a comment"}).click();
      await page.getByRole("textbox", {name: "Add a comment"}).fill(body);
      await page.getByRole("button", {name: "Post comment"}).click();
      await expect(panel.getByRole("article").filter({hasText: body})).toBeVisible();
    };
    ago = 90 * minute;
    await post("Is the date final?");
    await post("Add a map.");
    await expect(row).toHaveAccessibleName(/ 2 open comments across versions/u);
    const question = panel.getByRole("article").filter({hasText: "Is the date final?"});
    const time = question.locator("header time").first();
    const written = await time.getAttribute("datetime");
    const shown = await time.textContent();

    ago = 0;
    await question.getByRole("button", {exact: true, name: "Reply"}).click();
    await question.getByRole("textbox", {exact: true, name: "Reply"}).fill("Yes.");
    await question.getByRole("button", {name: "Post reply"}).click();
    const reply = question.locator(".as-comment-replies time");
    await expect(reply).toBeVisible();
    await expect(time).toHaveAttribute("datetime", written ?? "");
    await expect(time).toHaveText(shown ?? "");
    await expect(reply).not.toHaveText(shown ?? "");

    await panel.getByRole("article").filter({hasText: "Add a map."})
      .getByRole("button", {name: "Resolve"}).click();
    await expect(row).toHaveAccessibleName(/ 1 open comment across versions/u);
    await expect(panel.getByRole("tab", {name: "Comments 1"})).toBeVisible();
    await page.reload();
    await expect(row).toHaveAccessibleName(/ 1 open comment across versions/u);
    await panel.getByRole("combobox", {name: "Comment filter"}).selectOption("resolved");
    await panel.getByRole("button", {name: "Reopen"}).click();
    await expect(row).toHaveAccessibleName(/ 2 open comments across versions/u);
  });
});
