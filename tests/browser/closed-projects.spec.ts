import {AxeBuilder} from "@axe-core/playwright";
import {expect, type Page, test} from "@playwright/test";
import {z} from "zod";

import {publishNew} from "../support/publishing.js";
import {
  admitMember,
  type BrowserFixture,
  signInMember,
  startBrowserFixture,
  stopBrowserFixture,
} from "./browser-fixture.js";

const artifactSchema = z.object({artifact: z.object({accessSetting: z.string()}).loose()}).loose();

/** Create a project in Settings, and answer its ID. */
async function createProject(
  {page, server}: BrowserFixture,
  name: string,
  access: "Closed" | "Open",
): Promise<string> {
  await page.goto(`${server.baseUrl}/review/settings/projects`);
  await page.getByRole("button", {name: "New project"}).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Project name").fill(name);
  await expect(dialog.getByRole("radio", {name: "Open"})).toBeChecked();
  await dialog.getByRole("radio", {name: access}).check();
  await dialog.getByRole("button", {name: "Create project"}).click();
  await page.waitForURL(access === "Closed" ? /\/settings\/projects\/prj_/u : /\/review\?project=prj_(?!default)/u);
  return /prj_[\w-]+/u.exec(page.url())?.[0] ?? "";
}

const peopleOf = (page: Page) => page.getByRole("list", {name: "People in this project"});
const noViolations = async (page: Page) => {
  const {violations} = await new AxeBuilder({page}).withTags(["wcag2a", "wcag2aa"]).analyze();
  expect(violations).toEqual([]);
};

test("PRJ-009-B: a member creates a closed project, adds a person, and finds it in the list", async ({browser}) => {
  const fixture = await startBrowserFixture(browser);
  const {installation, page, server} = fixture;
  try {
    const ada = await admitMember(fixture, "Ada", "member");
    const ben = await admitMember(fixture, "Ben", "member");
    await signInMember(fixture, ada);
    const project = await createProject(fixture, "Contract review", "Closed");

    // The settings of the new project have its people.
    await expect(page.getByText("Admins and owners also enter.")).toBeVisible();
    await expect(peopleOf(page).getByRole("listitem")).toHaveText([/^Ada\s*You · Created this project/u]);
    await page.getByLabel("Add a person").fill("ben@");
    await page.getByRole("button", {name: "Add Ben"}).click();
    await expect(page.getByText("Ben can enter this project now.")).toBeVisible();
    await expect(peopleOf(page).getByRole("listitem")).toHaveCount(2);
    await expect(page.getByLabel("Add a person")).toHaveValue("");
    await noViolations(page);
    await publishNew(server, installation, {
      accessSetting: "account_required",
      content: "<!doctype html><title>Terms</title><h1>Terms</h1>",
      idempotencyKey: "closed-projects-default",
      name: "Handbook",
      projectId: "prj_default",
    });

    // The other person finds the project by a part of its name, with its mark.
    await signInMember(fixture, ben);
    await page.goto(`${server.baseUrl}/review/settings/projects`);
    const active = page.getByRole("table", {name: "Projects", exact: true}).getByRole("row");
    await expect(active).toHaveCount(3);
    await page.getByRole("searchbox", {name: "Search projects"}).fill("REVI");
    await expect(active).toHaveCount(2);
    await expect(active.last().getByRole("img", {name: "Closed project"})).toBeVisible();
    await noViolations(page);
    await page.getByRole("searchbox").fill("nothing");
    await expect(page.getByRole("heading", {name: "No matching projects"})).toBeVisible();
    await page.getByRole("button", {name: "Clear search"}).click();
    await active.filter({hasText: "Contract review"}).getByRole("link", {name: "Settings"}).click();

    // A person who did not create it changes the name, and does not manage it.
    await expect(peopleOf(page).getByRole("listitem")).toHaveCount(2);
    await expect(page.getByRole("button", {name: "Remove Ada"})).toHaveCount(0);
    await expect(page.getByRole("button", {name: "Open to all members"})).toHaveCount(0);
    await expect(page.getByRole("button", {name: "Archive project"})).toHaveCount(0);
    await page.getByLabel("Project name").fill("Contract 2027");
    await page.getByRole("button", {name: "Save name"}).click();
    await expect(page.getByRole("heading", {level: 1, name: "Contract 2027"})).toBeVisible();

    // A person who leaves does not see the project any more.
    await page.getByRole("button", {name: "Leave"}).click();
    await page.getByRole("button", {name: "Leave project"}).click();
    await expect(page.getByRole("heading", {level: 1, name: "Projects"})).toBeVisible();
    await expect(active).toHaveCount(2);
    await page.goto(`${server.baseUrl}/review?project=${project}`);
    await expect(page.getByRole("heading", {name: "Project unavailable"})).toBeVisible();
  } finally {
    await stopBrowserFixture(fixture);
  }
});

test("PRJ-009: the creator closes and opens a project after its number of public links, and archived projects are apart", async ({browser}) => {
  const fixture = await startBrowserFixture(browser);
  const {installation, page, server} = fixture;
  try {
    await signInMember(fixture, await admitMember(fixture, "Ada", "member"));
    const project = await createProject(fixture, "Marketing", "Open");
    await publishNew(server, installation, {
      accessSetting: "public_link",
      content: "<!doctype html><title>Campaign</title><h1>Campaign</h1>",
      idempotencyKey: "closed-projects-public",
      name: "Campaign",
      projectId: project,
    });
    await page.goto(`${server.baseUrl}/review/settings/projects/${project}`);
    await expect(peopleOf(page)).toHaveCount(0);
    await page.getByRole("button", {name: "Close project"}).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByRole("status")).toHaveText(
      "1 public link stays open. Each person with the link can open its artifact.",
    );
    await noViolations(page);
    await dialog.getByRole("button", {name: "Close project"}).click();
    await expect(dialog).toBeHidden();
    await expect(peopleOf(page).getByRole("listitem")).toHaveCount(1);

    await page.getByRole("button", {name: "Open to all members"}).click();
    await dialog.getByRole("button", {name: "Open to all members"}).click();
    await expect(page.getByText("This project is open. Each member can enter.")).toBeVisible();

    await page.getByRole("button", {name: "Archive project"}).click();
    await dialog.getByRole("button", {name: "Archive project"}).click();
    await expect(dialog).toBeHidden();
    await page.goto(`${server.baseUrl}/review/settings/projects`);
    await expect(page.getByRole("table", {name: "Archived projects"}).getByRole("row").last())
      .toContainText("Marketing");
    await expect(page.getByRole("table", {name: "Projects", exact: true})).not.toContainText("Marketing");
    await page.goto(`${server.baseUrl}/review?project=prj_default`);
    await page.getByRole("button", {name: /^Current project:/u}).click();
    await expect(page.getByRole("group", {name: "Archived projects"}).getByRole("option"))
      .toHaveText(["Marketing"]);
  } finally {
    await stopBrowserFixture(fixture);
  }
});

test("PRJ-009-F: a change that the server refuses keeps the entered values", async ({browser}) => {
  const fixture = await startBrowserFixture(browser);
  const {page} = fixture;
  try {
    const ada = await admitMember(fixture, "Ada", "member");
    await admitMember(fixture, "Ben", "member");
    await signInMember(fixture, ada);
    await createProject(fixture, "Contract review", "Closed");
    const refuse = (method: string) => page.route(/\/api\/v1\/projects/u, async (route) => {
      if (route.request().method() !== method) return route.fallback();
      return route.fulfill({
        contentType: "application/json",
        json: {error: {code: "IDENTITY_NOT_FOUND", message: "The person must be an active member of this installation."}},
        status: 404,
      });
    });

    // An admin deactivates the person after the search.
    await page.getByLabel("Add a person").fill("ben");
    const add = page.getByRole("button", {name: "Add Ben"});
    await expect(add).toBeVisible();
    await refuse("PUT");
    await add.click();
    await expect(page.getByRole("alert")).toHaveText("The person must be an active member of this installation.");
    await expect(page.getByLabel("Add a person")).toHaveValue("ben");
    await expect(peopleOf(page).getByRole("listitem")).toHaveCount(1);

    await refuse("PATCH");
    await page.getByLabel("Project name").fill("Purchase");
    await page.getByRole("button", {name: "Save name"}).click();
    await expect(page.getByRole("heading", {name: "Request failed"})).toBeVisible();
    await expect(page.getByLabel("Project name")).toHaveValue("Purchase");

    await page.goto(`${fixture.server.baseUrl}/review/settings/projects`);
    await refuse("POST");
    await page.getByRole("button", {name: "New project"}).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("Project name").fill("Other work");
    await dialog.getByRole("radio", {name: "Closed"}).check();
    await dialog.getByRole("button", {name: "Create project"}).click();
    await expect(dialog.getByRole("alert")).toBeVisible();
    await expect(dialog.getByLabel("Project name")).toHaveValue("Other work");
    await expect(dialog.getByRole("radio", {name: "Closed"})).toBeChecked();
  } finally {
    await stopBrowserFixture(fixture);
  }
});

for (const {levels, locale, open, save, share} of [
  {
    levels: ["Only the owner", "Project: each person in this project", "Public: anyone with the link"],
    locale: "en-US",
    open: /^Comments/u,
    save: /^Save/u,
    share: "Share",
  },
  {
    levels: ["Só o dono", "Projeto: todas as pessoas deste projeto", "Público: qualquer pessoa com o link"],
    locale: "pt-BR",
    open: /^Comentários/u,
    save: /^Salvar/u,
    share: "Compartilhar",
  },
  {
    levels: ["Solo el propietario", "Proyecto: todas las personas de este proyecto", "Público: cualquier persona con el enlace"],
    locale: "es-MX",
    open: /^Comentarios/u,
    save: /^Guardar/u,
    share: "Compartir",
  },
] as const) {
  test(`PRJ-010-B: a person selects each level in ${locale}, and the server stores its value`, async ({browser}) => {
    const fixture = await startBrowserFixture(browser, {locale});
    const {installation, page, server} = fixture;
    try {
      const {body: {artifact}} = await publishNew(server, installation, {
        accessSetting: "account_required",
        content: "<!doctype html><title>Plan</title><h1>Plan</h1>",
        idempotencyKey: "closed-projects-levels",
        name: "Plan",
      });
      await page.goto(`${server.baseUrl}/review?project=prj_default`);
      await page.locator(".as-artifact-card").first().click();
      await page.getByRole("toolbar").getByRole("button", {name: open}).click();
      await page.locator(".as-preview-header").getByRole("button", {exact: true, name: share}).click();
      const choice = page.getByRole("dialog").getByRole("combobox").first();
      await expect(choice.locator("option")).toHaveText([...levels]);
      for (const [level, value] of [
        [levels[2], "public_link"], [levels[0], "restricted"], [levels[1], "account_required"],
      ] as const) {
        // Each choice starts from the level before it.
        // eslint-disable-next-line no-await-in-loop
        await choice.selectOption(level);
        // eslint-disable-next-line no-await-in-loop
        const [changed] = await Promise.all([
          page.waitForResponse((response) => response.request().method() === "PATCH"),
          page.getByRole("dialog").getByRole("button", {name: save}).click(),
        ]);
        // eslint-disable-next-line no-await-in-loop
        expect(artifactSchema.parse(await changed.json()).artifact)
          .toMatchObject({accessSetting: value, id: artifact.id});
        // eslint-disable-next-line no-await-in-loop
        await expect(page.locator(`.as-preview-header [data-access=${value}]`)).toBeVisible();
      }
    } finally {
      await stopBrowserFixture(fixture);
    }
  });
}
