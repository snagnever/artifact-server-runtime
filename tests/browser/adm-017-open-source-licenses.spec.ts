import {AxeBuilder} from "@axe-core/playwright";
import {expect, test} from "@playwright/test";

import {localLogin, startBrowserFixture, stopBrowserFixture} from "./browser-fixture.js";
import {htmlFile, publishFiles} from "./review-files-fixture.js";

test("ADM-017-B: Help leads to the credit of the original project and the license of each library and font", async ({browser}) => {
  const fixture = await startBrowserFixture(browser);
  const {page, server} = fixture;
  try {
    await publishFiles(fixture, [htmlFile("index.html", "Guide")]);
    await localLogin(fixture);
    await page.goto(`${server.baseUrl}/review/settings/help`);
    await page.getByRole("link", {name: "Open source licenses"}).click();
    await expect(page.getByRole("heading", {level: 1, name: "Open source licenses"})).toBeVisible();
    await expect(page.getByRole("navigation", {name: "Settings"}).getByRole("link", {name: "Help"}))
      .toHaveAttribute("aria-current", "page");

    const original = page.getByRole("region", {name: "Original project"});
    await expect(original.getByRole("link", {name: "Artifact Server"}))
      .toHaveAttribute("href", "https://github.com/plannotator/artifact-server");
    await original.getByText("MIT OR Apache-2.0").click();
    await expect(original.getByText("Copyright (c) 2026 backnotprop")).toBeVisible();

    // Vite does not report Mermaid, the fonts, and the packages with only styles.
    const libraries = page.getByRole("region", {name: "Libraries"});
    const fonts = page.getByRole("region", {name: "Fonts"});
    const licenses = [
      {copyright: "Copyright (c) Meta Platforms", list: libraries, name: /^react \d/u},
      {copyright: "Knut Sveidqvist", list: libraries, name: /^mermaid \d/u},
      {copyright: "Tailwind Labs", list: libraries, name: /^tailwindcss \d/u},
      {copyright: "Copyright 2025 backnotprop", list: libraries, name: /^@plannotator\/ui \d/u},
      {copyright: "SIL OPEN FONT LICENSE", list: fonts, name: /^@fontsource-variable\/geist \d/u},
    ];
    await Promise.all(licenses.map(async ({copyright, list, name}) => {
      const item = list.getByRole("listitem").filter({has: page.getByText(name)});
      const text = item.getByText(copyright).first();
      await expect(text).toBeHidden();
      // The items open at the same time, so they cannot share the real pointer.
      await item.locator("summary").dispatchEvent("click");
      await expect(text).toBeVisible();
    }));
    expect((await new AxeBuilder({page}).withTags(["wcag2a", "wcag2aa"]).analyze()).violations)
      .toEqual([]);

    await page.setViewportSize({height: 800, width: 360});
    expect(await page.evaluate(() =>
      document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);

    // A visitor of a public link has no session and also receives the code.
    const response = await fetch(`${server.baseUrl}/licenses.txt`);
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("text/plain; charset=utf-8");
    const text = await response.text();
    expect(text).toContain("Artifact Lib is based on Artifact Server");
    expect(text).toContain("Knut Sveidqvist");
  } finally {
    await stopBrowserFixture(fixture);
  }
});

test("ADM-017-F: a list that does not load keeps the credit of the original project, and Try again shows the list", async ({browser}) => {
  const fixture = await startBrowserFixture(browser);
  const {page, server} = fixture;
  try {
    await publishFiles(fixture, [htmlFile("index.html", "Guide")]);
    await localLogin(fixture);
    await page.route("**/licenses.json", (route) => route.abort());
    await page.goto(`${server.baseUrl}/review/settings/licenses`);
    await expect(page.getByRole("heading", {name: "Request failed"})).toBeVisible();
    await expect(page.getByRole("link", {name: "Artifact Server"})).toBeVisible();
    await page.unroute("**/licenses.json");
    await page.getByRole("button", {name: "Try again"}).click();
    await expect(page.getByRole("region", {name: "Libraries"})).toBeVisible();
    await expect(page.getByRole("heading", {name: "Request failed"})).toHaveCount(0);
  } finally {
    await stopBrowserFixture(fixture);
  }
});
