import {AxeBuilder} from "@axe-core/playwright";
import {expect, test} from "@playwright/test";
import {z} from "zod";

import {startBrowserFixture, stopBrowserFixture} from "./browser-fixture.js";
import {serveWorkspaces} from "./workspace-answers.js";

const requestSchema = z.object({email: z.string(), role: z.string()}).strict();
const link = `https://account.example.com/invitation?token=${"s".repeat(43)}`;

test("an admin invites a person, copies the link, and cancels the invitation", async ({browser}) => {
  const fixture = await startBrowserFixture(browser);
  const {context, page, server} = fixture;
  try {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await serveWorkspaces(page, []);
    const waiting = new Map([["old", {
      createdAt: "2026-12-28T12:00:00.000Z",
      email: "waiting@example.test",
      expiresAt: "2027-01-04T12:00:00.000Z",
      id: "old",
      invitedBy: "Ana",
      role: "administrator",
    }]]);
    await page.route("**/api/v1/invitations", async (route) => {
      if (route.request().method() === "GET") {
        await route.fulfill({json: {invitations: [...waiting.values()]}});
        return;
      }
      const {email, role} = requestSchema.parse(route.request().postDataJSON());
      if (email === "member@example.test") {
        await route.fulfill({json: {error: {
          code: "IDENTITY_CONFLICT",
          message: "This address is already in the list of people. Activate the person there if they have no access.",
        }}, status: 409});
        return;
      }
      await route.fulfill({json: {
        invitation: {
          createdAt: "2026-12-30T12:00:00.000Z",
          email,
          expiresAt: "2027-01-06T12:00:00.000Z",
          id: "new",
          invitedBy: "Local administrator",
          role,
        },
        url: link,
      }, status: 201});
    });
    await page.route("**/api/v1/invitations/*/cancel", (route) => route.fulfill({status: 204}));
    await page.setViewportSize({height: 700, width: 360});
    await page.goto(`${server.baseUrl}/review/settings/members`);

    const list = page.getByRole("region", {name: "Invitations"}).getByRole("listitem");
    await expect(list).toHaveCount(1);
    await expect(list).toContainText("Admin · Invited by Ana · Valid until");
    await expect(page.getByRole("button", {name: "Admit member"})).toHaveCount(0);
    const invite = page.getByRole("button", {name: "Invite person"});
    await invite.click();
    const dialog = page.getByRole("dialog");
    const email = dialog.getByLabel("Email");
    const create = dialog.getByRole("button", {name: "Create invitation"});
    await expect(create).toBeDisabled();
    await email.fill("member@example.test");
    await create.click();
    await expect(dialog.getByRole("alert")).toBeFocused();
    await expect(dialog.getByRole("alert")).toContainText("already in the list of people");
    await email.fill("bruno@example.test");
    await create.click();

    await expect(dialog.getByRole("heading", {name: "Send this link"})).toBeFocused();
    await expect(dialog).toContainText("bruno@example.test");
    await expect(dialog.getByLabel("Invitation link")).toHaveValue(link);
    await dialog.getByRole("button", {name: "Copy link"}).click();
    await expect(dialog.getByRole("status")).toHaveText("Link copied.");
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(link);
    const inDialog = await new AxeBuilder({page}).include("[role=dialog]")
      .withTags(["wcag2a", "wcag2aa"]).analyze();
    expect(inDialog.violations).toEqual([]);
    await dialog.getByRole("button", {name: "Close"}).first().click();
    await expect(dialog).toBeHidden();
    await expect(invite).toBeFocused();

    await expect(list).toHaveCount(2);
    await expect(list.first()).toContainText("bruno@example.test");
    await expect(list.first()).toContainText("Member");
    expect(await page.content()).not.toContain(link);
    const {violations} = await new AxeBuilder({page}).withTags(["wcag2a", "wcag2aa"]).analyze();
    expect(violations).toEqual([]);
    await page.getByRole("button", {name: "Cancel the invitation of waiting@example.test"}).click();
    await expect(list).toHaveCount(1);
    await expect(page.getByText("The invitation of waiting@example.test is canceled."))
      .toBeVisible();
    expect(await page.evaluate(() =>
      document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
  } finally {
    await stopBrowserFixture(fixture);
  }
});

test("a standalone installation admits members and has no invitations", async ({browser}) => {
  const fixture = await startBrowserFixture(browser);
  const {page, server} = fixture;
  try {
    const asked: string[] = [];
    page.on("request", (request) => {
      if (request.url().includes("/invitations")) asked.push(request.url());
    });
    await page.goto(`${server.baseUrl}/review/settings/members`);
    await expect(page.getByRole("button", {name: "Admit member"})).toBeVisible();
    await expect(page.getByRole("heading", {name: "Invitations"})).toHaveCount(0);
    expect(asked).toEqual([]);
  } finally {
    await stopBrowserFixture(fixture);
  }
});
