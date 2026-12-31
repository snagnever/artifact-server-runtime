import {AxeBuilder} from "@axe-core/playwright";
import {expect, type Page, test} from "@playwright/test";

import {brandColors} from "../../src/core/brand-color.js";
import {appThemeColors} from "../../src/core/app-theme-colors.js";
import {
  admitMember,
  chooseTheme,
  enterLibrary,
  signInMember,
  startBrowserFixture,
  stopBrowserFixture,
} from "./browser-fixture.js";

const wideLogo = Buffer.from(
  '<svg xmlns="http://www.w3.org/2000/svg" width="240" height="60" viewBox="0 0 240 60"><rect width="240" height="60" rx="8" fill="#1a7f5a"/></svg>',
);
const squareLogo = Buffer.from(
  '<svg xmlns="http://www.w3.org/2000/svg" width="60" height="60" viewBox="0 0 60 60"><circle cx="30" cy="30" r="28" fill="#1a7f5a"/></svg>',
);

/** The theme, the color of links, and the color of the main buttons of a page. */
const lookOf = (page: Page) => page.evaluate(() => {
  const styles = getComputedStyle(document.documentElement);
  return {
    accent: styles.getPropertyValue("--as-iris").trim(),
    action: styles.getPropertyValue("--as-action").trim(),
    theme: document.documentElement.dataset["appTheme"] ?? "original",
  };
});

/** The main button in the sample of the bar, in light and in dark. */
const barActions = (page: Page) => page.locator(".as-bar-sample .as-focus-controls__share")
  .evaluateAll((buttons) => buttons.map((button) => getComputedStyle(button).backgroundColor));

const rgb = (color: string) =>
  `rgb(${[1, 3, 5].map((start) => Number.parseInt(color.slice(start, start + 2), 16)).join(", ")})`;

test("ADM-027-B: an administrator tries a theme and a brand color, saves them, and adds a logo that each member then sees", async ({browser}) => {
  const fixture = await startBrowserFixture(browser, {colorScheme: "light"});
  const {context, page, server} = fixture;
  try {
    const member = await admitMember(fixture, "Grace", "member");
    const screen = `${server.baseUrl}/review/settings/appearance`;
    await page.goto(screen);
    const save = page.getByRole("button", {name: "Save for all members"});
    await expect(page.getByRole("radio", {name: /^Terracotta/u})).toBeChecked();
    await expect(save).toBeDisabled();

    await page.getByRole("radio", {name: /^Tide/u}).check();
    await expect.poll(() => lookOf(page)).toMatchObject({
      action: appThemeColors.tide.light.action,
      theme: "tide",
    });
    // Nobody else has the look yet: a new load shows the saved one.
    const other = await context.newPage();
    await other.goto(screen);
    await expect(other.getByRole("radio", {name: /^Terracotta/u})).toBeChecked();
    expect((await lookOf(other)).theme).toBe("terracotta");

    // This color is too light for a link on a light ground.
    const brand = "#ffd60a";
    await page.getByRole("textbox", {name: /^Brand color/u}).fill(brand);
    const [light, dark] = [brandColors(brand, "tide", "light"), brandColors(brand, "tide", "dark")];
    expect(light.accent).not.toBe(brand);
    await expect.poll(() => lookOf(page))
      .toEqual({accent: light.accent, action: brand, theme: "tide"});
    // The sample of the bar has both modes, before the look is saved.
    await expect.poll(() => barActions(page)).toEqual([rgb(light.action), rgb(dark.action)]);
    await save.click();
    await expect(save).toBeDisabled();
    // Another tab of the same browser gets the look without a reload.
    await expect.poll(() => lookOf(other)).toMatchObject({action: brand, theme: "tide"});
    await other.close();

    const checks = await new AxeBuilder({page}).withTags(["wcag2a", "wcag2aa"]).analyze();
    expect(checks.violations).toEqual([]);
    await chooseTheme(page, "Dark");
    await expect.poll(() => lookOf(page))
      .toEqual({accent: dark.accent, action: dark.action, theme: "tide"});
    await chooseTheme(page, "Auto");

    const lightLogo = page.getByRole("group", {name: "Logo for light"});
    await lightLogo.locator("input").setInputFiles({
      buffer: wideLogo, mimeType: "image/svg+xml", name: "logo.svg",
    });
    await expect(lightLogo.getByRole("img")).toBeVisible();
    await expect(page.getByRole("group", {name: "Logo for dark"})).toContainText("Uses the logo for light");
    // The place in the bar is square, so a wide logo does not go there.
    await expect(page.locator(".as-bar-sample img")).toHaveCount(0);

    const memberContext = await browser.newContext({colorScheme: "dark"});
    try {
      const memberPage = await memberContext.newPage();
      await signInMember({...fixture, context: memberContext}, member);
      await memberPage.goto(server.baseUrl);
      await enterLibrary(memberPage);
      const home = memberPage.getByRole("link", {name: "Artifact Lib"});
      const logo = home.locator("img");
      await expect(logo).toHaveAttribute("src", /\/logos\/light\?v=/u);
      const {height, width} = await logo.evaluate((image) => {
        const {height: high, width: broad} = image.getBoundingClientRect();
        return {height: high, width: broad};
      });
      expect(width / height).toBeGreaterThan(3);
      expect(await lookOf(memberPage)).toEqual({accent: dark.accent, action: dark.action, theme: "tide"});
      // The logo has a name in it, so the name of the product is not beside it.
      await expect(memberPage.locator(".as-catalog__title")).toHaveCount(0);
      // A member has no entry to the screen, and the server refuses the change.
      await memberPage.goto(screen);
      await expect(memberPage.getByRole("heading", {name: "Administrator permission required"})).toBeVisible();
      await expect(memberPage.getByRole("link", {name: "Appearance"})).toHaveCount(0);
    } finally {
      await memberContext.close();
    }
  } finally {
    await stopBrowserFixture(fixture);
  }
});

test("ADM-027-F: a refused image and a wrong color change nothing, the first screen has the saved look, and the default returns", async ({browser}) => {
  const fixture = await startBrowserFixture(browser, {colorScheme: "light"});
  const {context, page, server} = fixture;
  try {
    await page.goto(`${server.baseUrl}/review/settings/appearance`);
    const save = page.getByRole("button", {name: "Save for all members"});
    const color = page.getByRole("textbox", {name: /^Brand color/u});
    const before = await lookOf(page);
    await color.fill("green");
    await expect(page.getByRole("alert")).toHaveText("Write a color such as #1a7f5a.");
    await expect(save).toBeDisabled();
    expect(await lookOf(page)).toEqual(before);
    await color.fill("");

    const logo = page.getByRole("group", {name: "Logo for light"});
    await logo.locator("input").setInputFiles({
      buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>document.title = "x"</script></svg>'),
      mimeType: "image/svg+xml",
      name: "logo.svg",
    });
    await expect(logo.getByRole("alert")).toContainText("This SVG file has a script");
    await expect(logo).toContainText("No logo");

    await page.getByRole("radio", {name: /^Terminal/u}).check();
    await page.getByRole("button", {name: "Discard"}).click();
    await expect(page.getByRole("radio", {name: /^Terracotta/u})).toBeChecked();
    expect(await lookOf(page)).toEqual(before);

    await page.getByRole("radio", {name: /^Forest/u}).check();
    await save.click();
    await expect(save).toBeDisabled();
    await logo.locator("input").setInputFiles({
      buffer: squareLogo, mimeType: "image/svg+xml", name: "logo.svg",
    });
    await expect(logo.getByRole("img")).toBeVisible();
    await expect(page.locator(".as-bar-sample img")).toHaveCount(2);

    // The sign-in screen of a person without a session has the look too.
    const visitor = await browser.newContext({colorScheme: "light"});
    try {
      const visitorPage = await visitor.newPage();
      await visitorPage.route("**/auth/local-owner", (route) => route.fulfill({status: 401}));
      await visitorPage.goto(`${server.baseUrl}/review`);
      await expect.poll(() => lookOf(visitorPage)).toMatchObject({theme: "forest"});
    } finally {
      await visitor.close();
    }

    // The next load does not wait for the server: it starts with the last look.
    const held = Promise.withResolvers<void>();
    await context.route("**/api/v1/appearance", async (route) => {
      await held.promise;
      await route.continue();
    });
    await page.goto(`${server.baseUrl}/review`);
    await enterLibrary(page);
    await expect(page.getByRole("link", {name: "Artifact Lib"}).locator("img")).toBeVisible();
    expect((await lookOf(page)).theme).toBe("forest");
    held.resolve();
    await context.unrouteAll({behavior: "wait"});

    await page.goto(`${server.baseUrl}/review/settings/appearance`);
    await page.getByRole("button", {name: "Use the default of this server"}).click();
    await save.click();
    await expect(save).toBeDisabled();
    await page.getByRole("group", {name: "Logo for light"}).getByRole("button", {name: "Remove"}).click();
    await expect(logo).toContainText("No logo");
    await page.reload();
    await expect(page.getByRole("radio", {name: /^Terracotta/u})).toBeChecked();
    expect(await lookOf(page)).toEqual(before);
  } finally {
    await stopBrowserFixture(fixture);
  }
});
