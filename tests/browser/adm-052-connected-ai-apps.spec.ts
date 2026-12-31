import {AxeBuilder} from "@axe-core/playwright";
import {expect, test} from "@playwright/test";

import {
  type BrowserFixture,
  localLogin,
  startBrowserFixture,
  stopBrowserFixture,
} from "./browser-fixture.js";

/** Send the first request of an AI app that uses the account of the owner. */
async function connectApp({installation, server}: BrowserFixture, name: string): Promise<void> {
  const response = await fetch(`${server.baseUrl}/mcp`, {
    body: JSON.stringify({
      id: 1,
      jsonrpc: "2.0",
      method: "initialize",
      params: {capabilities: {}, clientInfo: {name, version: "1"}, protocolVersion: "2025-06-18"},
    }),
    headers: {
      Accept: "application/json, text/event-stream",
      Authorization: `Bearer ${installation.apiToken}`,
      "Content-Type": "application/json",
    },
    method: "POST",
  });
  expect(response.status).toBe(200);
}

test("ADM-052-B: Connect your AI shows an app when it connects, without a reload", async ({browser}) => {
  const fixture = await startBrowserFixture(browser);
  const {page, server} = fixture;
  try {
    await localLogin(fixture);
    await page.goto(`${server.baseUrl}/review/settings/mcp`);
    const connected = page.getByRole("region", {name: "Connected apps"});
    await expect(connected.getByRole("status")).toContainText("No AI is connected to your account yet.");

    await connectApp(fixture, "claude-code");
    await expect(connected.getByRole("status")).toHaveText("Claude Code is connected.", {timeout: 15_000});
    await expect(connected.getByRole("listitem")).toContainText(["Claude Code"]);
    expect((await new AxeBuilder({page}).withTags(["wcag2a", "wcag2aa"]).analyze()).violations)
      .toEqual([]);

    // A later visit has the app, and says nothing new.
    await page.reload();
    await expect(connected.getByRole("listitem")).toContainText(["Last connection:"]);
    await expect(connected.getByRole("status")).toBeEmpty();
  } finally {
    await stopBrowserFixture(fixture);
  }
});

test("ADM-052-F: the steps stay when the server cannot say which apps are connected", async ({browser}) => {
  const fixture = await startBrowserFixture(browser);
  const {page, server} = fixture;
  try {
    await localLogin(fixture);
    await page.route("**/api/v1/ai-connections", (route) => route.fulfill({status: 503}));
    await page.goto(`${server.baseUrl}/review/settings/mcp`);
    await expect(page.getByRole("list", {name: "Steps"})).toContainText("Check the connection.");
    await expect(page.getByText("No AI is connected to your account yet.")).toHaveCount(0);
  } finally {
    await stopBrowserFixture(fixture);
  }
});
