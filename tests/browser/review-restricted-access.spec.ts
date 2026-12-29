import {expect, test, type Page} from "@playwright/test";
import {z} from "zod";

import {RestrictedAccessClient} from "../support/restricted-access.js";
import {localLogin, startBrowserFixture, stopBrowserFixture} from "./browser-fixture.js";

test("VIS-002-B VIS-002-F ADM-005-F: an older Public links confirmation cannot widen access to a restricted release", async ({browser}) => {
  const fixture = await startBrowserFixture(browser, {hasTouch: true});
  const {page, context, server, installation} = fixture;
  try {
    const client = await RestrictedAccessClient.start(server, installation);
    const owner = await client.member("Avery", "avery@example.test");
    const other = await client.member("Marsh", "marsh@example.test");
    const {artifact} = await client.publish(owner, installation, "Dune report", "public_link");
    await page.goto(`${server.baseUrl}/review/settings/public-links`);
    const row = page.getByRole("row").filter({hasText: artifact.name});
    await row.getByRole("checkbox", {name: `Select ${artifact.name}`}).check();
    const address = await row.getByRole("link", {name: "Review Dune report"}).getAttribute("href");
    if (address === null) throw new Error("Missing Review link.");
    await row.getByRole("button", {name: "Close link"}).tap();
    const confirm = page.getByRole("dialog");
    await expect(confirm).toContainText("Version 1");

    const editor = await context.newPage();
    await editor.setViewportSize({width: 320, height: 640});
    await editor.goto(new URL(address, server.baseUrl).href);
    await editor.getByRole("button", {name: "Share", exact: true}).tap();
    const share = editor.getByRole("dialog", {name: "Share artifact"});
    const access = share.getByRole("combobox", {name: "Who can open it"});
    await expect(access.getByRole("option")).toHaveText([
      "Private: only the owner", "Company: members of this server", "Public: anyone with the link",
    ]);
    await access.selectOption("Private: only the owner");
    await share.getByRole("button", {name: "Save", exact: true}).tap();
    await expect(share.getByText("Only the owner and the server administrators can open the link.")).toBeVisible();
    await expect(share.getByRole("button", {name: "Copy link", exact: true})).toBeVisible();
    await share.getByRole("button", {name: "Advanced"}).tap();
    await share.getByRole("button", {name: "Review with an agent"}).tap();
    await expect(share.getByRole("textbox", {name: "Review prompt"})).toHaveValue(/Service keys cannot read it/u);
    await expect(share).toBeInViewport();
    expect((await client.read(owner, artifact.id)).accessSetting).toBe("restricted");
    expect(await client.listedNames(other)).not.toContain(artifact.name);

    await confirm.getByRole("button", {name: "Close link"}).tap();
    await expect(confirm).toBeHidden();
    expect((await client.read(owner, artifact.id)).accessSetting).toBe("restricted");
    expect(await client.listedNames(other)).not.toContain(artifact.name);
    await expect(page.getByText("1 link was not changed")).toBeVisible();
    await expect(page.getByRole("region", {name: "Bulk selection"})).toContainText("0 selected");
    await page.getByRole("button", {name: "Retry failed"}).tap();
    await expect(page.getByRole("heading", {name: "No public links"})).toBeVisible();
    await expect(page.getByText("1 link was already closed.")).toBeVisible();
    await expect(confirm).toHaveCount(0);
    expect((await client.read(owner, artifact.id)).accessSetting).toBe("restricted");
  } finally {
    await stopBrowserFixture(fixture);
  }
});

const accessOf = (page: Page) => page.getByRole("combobox", {name: "Who can open it"});

test("VIS-002-B AUTH-004-F: the owner sees Only me and a stale Share cannot replace that choice", async ({browser}) => {
  const fixture = await startBrowserFixture(browser);
  const {page, context, server, installation} = fixture;
  try {
    const client = await RestrictedAccessClient.start(server, installation);
    const other = await client.member("Sam", "sam@example.test");
    const {artifact} = await client.publish(other, installation, "Private notes", "account_required");
    await localLogin(fixture);
    const {principal} = z.object({principal: z.object({id: z.string()})}).parse(
      await (await page.request.get(`${server.baseUrl}/api/v1/session`)).json(),
    );
    const reassign = await client.api(client.administrator, "PUT", `/api/v1/artifacts/${artifact.id}/owner`, {
      expectedCurrentVersionId: artifact.currentVersionId,
      ownerPrincipalId: principal.id,
    });
    expect(reassign.status).toBe(200);
    const address = `${server.baseUrl}/review?project=${artifact.projectId}&artifact=${artifact.id}&version=${artifact.currentVersionId}`;
    const later = await context.newPage();
    await Promise.all([page, later].map(async (tab) => {
      await tab.goto(address);
      await tab.getByRole("button", {name: "Share", exact: true}).click();
      await expect(accessOf(tab)).toHaveValue("account_required");
    }));
    await accessOf(page).selectOption("Public: anyone with the link");
    await accessOf(later).selectOption("Private: only me");
    await later.getByRole("button", {name: "Save", exact: true}).click();
    await expect(later.getByRole("dialog")).toContainText("Only you and the server administrators can open the link.");
    await page.getByRole("button", {name: "Save and copy link"}).click();
    await expect(page.getByRole("alert")).toContainText("Check who can open it and choose again.");
    await expect(accessOf(page)).toHaveValue("restricted");
    await expect(page.getByRole("button", {name: "Save and copy link"})).toHaveCount(0);
    expect((await client.read(client.administrator, artifact.id)).accessSetting).toBe("restricted");
    expect(await client.listedNames(other)).not.toContain(artifact.name);
  } finally {
    await stopBrowserFixture(fixture);
  }
});
