import {AxeBuilder} from "@axe-core/playwright";
import {expect, test} from "@playwright/test";
import {z} from "zod";

import {signInAdministrator} from "../support/agent-dispatch.js";
import {
  type BrowserFixture,
  signInMember,
  startBrowserFixture,
  stopBrowserFixture,
} from "./browser-fixture.js";

const memberEnvelopeSchema = z.object({member: z.object({id: z.string()})});
const projectListSchema = z.object({
  projects: z.array(z.object({
    creatorPrincipalId: z.string().nullable(),
    id: z.string(),
    name: z.string(),
  })),
});

test("ROL-001-B ROL-001-F: an owner chooses the owners, and an admin sees them without controls", async ({browser}) => {
  const fixture = await startBrowserFixture(browser);
  const {page, server} = fixture;
  try {
    const admin = await admit(fixture, "Ada", "administrator");
    await admit(fixture, "Grace", "member");
    const people = `${server.baseUrl}/review/settings/members`;
    const row = (name: string) => page.getByRole("row").filter({hasText: `${name.toLowerCase()}@example.test`});
    const dialog = page.getByRole("dialog");

    await page.goto(people);
    const viewer = page.getByRole("row").filter({hasText: "Local administrator"});
    await expect(viewer.getByText("Owner", {exact: true})).toBeVisible();
    // An admission offers Member and Admin only.
    await page.getByRole("button", {name: "Admit member"}).click();
    await expect(dialog.getByLabel("Role").locator("option")).toHaveText(["Member", "Admin"]);
    await page.keyboard.press("Escape");
    const role = row("Grace").getByRole("combobox");
    await expect(role.locator("option")).toHaveText(["Member", "Admin", "Owner"]);
    await role.selectOption("owner");
    await expect(dialog).toContainText("will become an owner.");
    const checks = await new AxeBuilder({page}).include("[role=dialog]").withTags(["wcag2a", "wcag2aa"]).analyze();
    expect(checks.violations).toEqual([]);
    await dialog.getByRole("button", {name: "Change role"}).click();
    await expect(dialog).toBeHidden();
    await expect(role).toHaveValue("owner");
    await expect(row("Grace").getByRole("status")).toHaveText("Grace is now an owner.");

    await signInMember(fixture, admin);
    await page.goto(people);
    await expect(row("Grace").getByText("Owner", {exact: true})).toBeVisible();
    await expect(page.getByText("Only an owner can change an owner.")).toBeVisible();
    await expect(row("Grace").getByRole("combobox")).toHaveCount(0);
    await expect(row("Grace").getByRole("button", {name: "Deactivate"})).toHaveCount(0);
    await page.getByRole("button", {name: "Admit member"}).click();
    await dialog.getByLabel("Display name").fill("Hedy");
    await dialog.getByLabel("Email").fill("hedy@example.test");
    await dialog.getByRole("button", {name: "Admit member"}).click();
    await expect(row("Hedy").getByRole("combobox").locator("option")).toHaveText(["Member", "Admin"]);
  } finally {
    await stopBrowserFixture(fixture);
  }
});

test("ROL-002-B ROL-002-F: a member creates projects from Settings and from the project menu, and gets no project settings", async ({browser}) => {
  const fixture = await startBrowserFixture(browser);
  const {page, server} = fixture;
  try {
    const member = await admit(fixture, "Grace", "member");
    await signInMember(fixture, member);
    const picker = page.getByRole("button", {name: /^Current project:/u});
    const creation = () => page.waitForResponse((response) =>
      response.url().endsWith("/api/v1/projects") && response.request().method() === "POST");

    // With one project there is no project menu, so Settings is the first way.
    await page.goto(`${server.baseUrl}/review/settings/projects`);
    const actions = page.getByRole("row").filter({hasText: "Default"}).getByRole("link");
    await expect(actions).toHaveText(["Default", "Open artifacts"]);
    await page.getByRole("button", {name: "New project"}).click();
    await page.getByLabel("Project name").fill("Contract review");
    const [first] = await Promise.all([
      creation(),
      page.getByRole("button", {name: "Create project"}).click(),
    ]);
    expect(first.status()).toBe(201);
    await expect(picker).toContainText("Contract review");
    await picker.click();
    await expect(page.getByRole("button", {name: "New project"})).toBeVisible();
    await expect(page.getByRole("link", {name: "Project settings"})).toHaveCount(0);
    await expect(page.getByRole("link", {name: "Manage projects"})).toHaveCount(0);
    await page.getByRole("button", {name: "New project"}).click();
    await page.getByLabel("Project name").fill("Marketing");
    const [second] = await Promise.all([
      creation(),
      page.getByRole("button", {name: "Create project"}).click(),
    ]);
    expect(second.status()).toBe(201);
    await expect(picker).toContainText("Marketing");

    const listed = await page.request.get(`${server.baseUrl}/api/v1/projects`);
    const {projects} = projectListSchema.parse(await listed.json());
    expect(projects.map(({creatorPrincipalId, name}) => [name, creatorPrincipalId])).toEqual([
      ["Default", null],
      ["Contract review", member],
      ["Marketing", member],
    ]);

    // The settings of a project stay with the admins and the owners.
    const id = projects.at(-1)?.id ?? "";
    await page.goto(`${server.baseUrl}/review/settings/projects/${id}`);
    await expect(page.getByRole("button", {name: "Archive project"})).toHaveCount(0);
    await expect(page.getByRole("heading", {name: "Project permission required"})).toBeVisible();

    await signInMember(fixture, await admit(fixture, "Ada", "administrator"));
    await page.goto(`${server.baseUrl}/review?project=${id}`);
    await picker.click();
    await expect(page.getByRole("link", {name: "Project settings"})).toBeVisible();
    await expect(page.getByRole("link", {name: "Manage projects"})).toBeVisible();
  } finally {
    await stopBrowserFixture(fixture);
  }
});

/** Admit one person as the local owner does, and answer their member ID. */
async function admit(
  {installation, server}: BrowserFixture,
  displayName: string,
  role: "administrator" | "member",
): Promise<string> {
  const cookies = await signInAdministrator(server, installation);
  const response = await fetch(`${server.baseUrl}/api/v1/members`, {
    body: JSON.stringify({displayName, email: `${displayName.toLowerCase()}@example.test`, role}),
    headers: {
      "Content-Type": "application/json",
      Cookie: cookies.header,
      Origin: server.baseUrl,
      "Sec-Fetch-Mode": "cors",
      "Sec-Fetch-Site": "same-origin",
      "X-CSRF-Token": cookies.csrf,
    },
    method: "POST",
  });
  expect(response.status).toBe(201);
  return memberEnvelopeSchema.parse(await response.json()).member.id;
}
