import {AxeBuilder} from "@axe-core/playwright";
import {expect, type Page, test} from "@playwright/test";

import {admitMember, enterLibrary, signInMember, startBrowserFixture, stopBrowserFixture} from "./browser-fixture.js";
import {htmlFile, publishFiles} from "./review-files-fixture.js";
import {admitToTeam, startTeamFixture, stopTeamFixture, type TeamFixture} from "./team-fixture.js";
import {serveWorkspaces} from "./workspace-answers.js";

const noViolations = async (page: Page): Promise<void> => {
  const {violations} = await new AxeBuilder({page}).withTags(["wcag2a", "wcag2aa", "wcag22aa"]).analyze();
  expect(violations).toEqual([]);
};
const widthOf = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth);
const signIn = async ({page, server}: TeamFixture): Promise<void> => {
  await page.goto(`${server.baseUrl}/review`);
  await page.getByRole("link", {exact: true, name: "Sign in"}).click();
  await enterLibrary(page);
  await expect(page.getByRole("link", {name: "Open settings"})).toBeVisible();
};
/** Send a change as the interface does, with the session of the browser. */
const change = (page: Page, route: string, method: string, name: string) =>
  page.evaluate(async (request) => {
    const csrf = /artifact_csrf=([^;]+)/u.exec(document.cookie)?.[1] ?? "";
    const response = await fetch(request.route, {
      body: JSON.stringify({name: request.name}),
      headers: {
        "Content-Type": "application/json",
        "Idempotency-Key": crypto.randomUUID(),
        "X-CSRF-Token": csrf,
      },
      method: request.method,
    });
    return response.status;
  }, {method, name, route});
const accountButton = (page: Page, name: string) => page.getByRole("button", {name: `Your account: ${name}`});

test("ADM-040-B: a visitor with a link learns whom to ask, and a person who signed out reads another text", async ({browser}) => {
  const fixture = await startTeamFixture(browser);
  const {page, provider, server} = fixture;
  try {
    const guide = await publishFiles(fixture, [htmlFile("index.html", "Guide")]);
    await page.goto(guide.links.review);
    const gate = page.getByRole("main");
    const invited = page.getByRole("heading", {name: "This page is only for invited people"});
    await expect(invited).toBeVisible();
    await expect(gate).toContainText("ask the person who sent you the link for access");
    await expect(gate.getByText(new URL(server.baseUrl).host)).toBeVisible();
    await noViolations(page);
    const text = await gate.innerText();

    // A page that does not exist gets the same text.
    const missing = new URL(guide.links.review);
    missing.searchParams.set("artifact", "art_missing");
    await page.goto(missing.href);
    await expect(invited).toBeVisible();
    expect(await gate.innerText()).toBe(text);

    await signIn(fixture);
    await accountButton(page, "Stub Administrator").click();
    await page.getByRole("button", {name: "Sign out"}).click();
    await expect(page.getByRole("heading", {name: "You signed out"})).toBeVisible();
    await page.goto(guide.links.review);
    await expect(invited).toBeVisible();

    // A login without an invitation explains the next step.
    provider.claims.email = "stranger@example.test";
    provider.claims.subject = "stranger";
    await page.getByRole("link", {exact: true, name: "Sign in"}).click();
    await expect(page.getByRole("heading", {name: "This account is not admitted"})).toBeVisible();
    await expect(page.getByText("stranger@example.test")).toBeVisible();
    await expect(page.getByRole("img", {name: "Artifact Lib"})).toBeVisible();
    await noViolations(page);
  } finally {
    await stopTeamFixture(fixture);
  }
});

test("ADM-040-F: a first visit names no ended session, and a session that the server ends does", async ({browser}) => {
  const fixture = await startTeamFixture(browser);
  const {context, page, server} = fixture;
  try {
    await page.goto(`${server.baseUrl}/review`);
    await expect(page.getByRole("heading", {name: "Sign in to continue"})).toBeVisible();
    await expect(page.getByText("ask an administrator to invite you")).toBeVisible();

    await signIn(fixture);
    await context.clearCookies({name: "artifact_session"});
    await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
    await expect(page.getByRole("heading", {name: "Your session ended"})).toBeVisible();
    await page.getByRole("link", {exact: true, name: "Sign in"}).click();
    await expect(page.getByRole("link", {name: "Open settings"})).toBeVisible();
  } finally {
    await stopTeamFixture(fixture);
  }
});

test("ADM-042-B: the header shows the account in use, and a person with one workspace reads its name", async ({browser}) => {
  const fixture = await startTeamFixture(browser);
  const {page} = fixture;
  try {
    await publishFiles(fixture, [htmlFile("index.html", "Guide")]);
    await serveWorkspaces(page, [
      {current: true, enterUrl: "https://acme.example.com/auth/login", name: "acme", title: "Acme Studio"},
    ]);
    await signIn(fixture);
    await expect(page.getByText("Acme Studio", {exact: true})).toBeVisible();
    const account = accountButton(page, "Stub Administrator");
    await expect(account).toHaveText("SA");
    await account.press("Enter");
    const menu = page.getByRole("dialog", {name: "Your account"});
    await expect(menu).toContainText("Stub Administrator");
    await expect(menu).toContainText("administrator@example.test");
    await expect(menu).toContainText("Acme Studio · Owner");
    await expect(menu.getByRole("link", {name: "All workspaces"}))
      .toHaveAttribute("href", "https://account.example.com/");
    await noViolations(page);
    await page.keyboard.press("Escape");
    await expect(account).toBeFocused();
    await page.setViewportSize({height: 640, width: 320});
    await expect(account).toBeInViewport({ratio: 1});
    expect(await widthOf(page)).toBe(320);
  } finally {
    await stopTeamFixture(fixture);
  }
});

test("ADM-042-B: the list beside an artifact shows the name of the project after the name of the workspace", async ({browser}) => {
  const fixture = await startTeamFixture(browser);
  const {page} = fixture;
  try {
    const {artifact, version} = await publishFiles(fixture, [htmlFile("index.html", "Guide")]);
    await serveWorkspaces(page, [
      {current: true, enterUrl: "https://acme.example.com/auth/login", name: "acme", title: "Workshop of the City Center"},
    ]);
    await signIn(fixture);
    expect(await change(page, "/api/v1/projects", "POST", "Hiring")).toBe(201);
    await page.goto(
      `${fixture.server.baseUrl}/review?project=${artifact.projectId}&artifact=${artifact.id}&version=${version.id}`,
    );
    const project = page.getByRole("button", {name: /^Current project: /u}).locator("span");
    await expect(project).toBeVisible();
    expect(await project.evaluate((node) => node.clientWidth > 0 && node.scrollWidth <= node.clientWidth)).toBe(true);
    const workspace = await page.getByText("Workshop of the City Center", {exact: true}).boundingBox();
    expect(workspace?.width ?? 0).toBeGreaterThan(40);
  } finally {
    await stopTeamFixture(fixture);
  }
});

test("ADM-042-F: a refused account read hides only the account, a failed sign out stays, and a local server has no account", async ({browser}) => {
  const fixture = await startTeamFixture(browser);
  const {page} = fixture;
  try {
    await signIn(fixture);
    const account = accountButton(page, "Stub Administrator");
    let refuse = true;
    await page.route("**/api/v1/session/logout", async (route) => {
      if (!refuse) {
        await route.continue();
        return;
      }
      await route.fulfill({json: {error: {code: "TEMPORARILY_UNAVAILABLE", message: "Busy"}}, status: 503});
    });
    await account.click();
    const signOut = page.getByRole("button", {name: "Sign out"});
    await signOut.click();
    await expect(page.getByRole("alert")).toContainText("Couldn’t confirm sign out");
    refuse = false;
    await page.route("**/api/v1/membership", (route) => route.fulfill({
      json: {error: {code: "TEMPORARILY_UNAVAILABLE", message: "Busy"}},
      status: 503,
    }));
    const answered = page.waitForResponse("**/api/v1/membership");
    await page.reload();
    await answered;
    await expect(page.getByRole("link", {name: "Open settings"})).toBeVisible();
    await expect(account).toHaveCount(0);
  } finally {
    await stopTeamFixture(fixture);
  }

  const local = await startBrowserFixture(browser);
  try {
    const asked: string[] = [];
    local.page.on("request", (request) => {
      if (request.url().endsWith("/api/v1/membership")) asked.push(request.url());
    });
    await local.page.goto(`${local.server.baseUrl}/review`);
    await enterLibrary(local.page);
    await expect(local.page.getByRole("link", {name: "Open settings"})).toBeVisible();
    await expect(local.page.getByRole("button", {name: /^Your account/u})).toHaveCount(0);
    expect(asked).toEqual([]);
  } finally {
    await stopBrowserFixture(local);
  }
});

test("ADM-043-B: Settings opens a first page with the account and each section, and a member finds the owners and admins", async ({browser}) => {
  const fixture = await startTeamFixture(browser);
  const {page} = fixture;
  try {
    await signIn(fixture);
    await page.getByRole("link", {name: "Open settings"}).click();
    await expect(page.getByRole("heading", {level: 1, name: "Settings"})).toBeVisible();
    await expect(page.getByRole("region", {name: "Your account"})).toContainText("administrator@example.test");
    const main = page.getByRole("main");
    await expect(main.getByRole("link", {name: /^People/u})).toContainText("Add people and choose their roles.");
    await expect(main.getByRole("link", {name: /^Connect your AI/u})).toBeVisible();
    await noViolations(page);

    await signInMember(fixture, await admitToTeam(fixture, "Max"));
    await page.reload();
    await expect(page.getByRole("region", {name: "Your account"})).toContainText("max@example.test");
    await expect(main.getByRole("link", {name: /^Shared links/u})).toHaveCount(0);
    await main.getByRole("link", {name: /^People/u}).click();
    const list = page.getByRole("list", {name: "Owners and admins"});
    await expect(list.getByRole("listitem").filter({hasText: "Stub Administrator"})).toContainText("Owner");
    await expect(list.getByRole("link", {name: "administrator@example.test"}))
      .toHaveAttribute("href", "mailto:administrator@example.test");
    await noViolations(page);
    await page.setViewportSize({height: 640, width: 320});
    expect(await widthOf(page)).toBe(320);
  } finally {
    await stopTeamFixture(fixture);
  }
});

test("ADM-043-F: a failed list of owners and admins gets a new attempt, and each old address of Settings stays", async ({browser}) => {
  const fixture = await startBrowserFixture(browser);
  const {page, server} = fixture;
  try {
    await signInMember(fixture, await admitMember(fixture, "Max", "member"));
    let refuse = true;
    await page.route("**/api/v1/administrators", async (route) => {
      if (!refuse) {
        await route.continue();
        return;
      }
      await route.fulfill({json: {error: {code: "TEMPORARILY_UNAVAILABLE", message: "Busy"}}, status: 503});
    });
    await page.goto(`${server.baseUrl}/review/settings/members`);
    await expect(page.getByText("Busy")).toBeVisible();
    refuse = false;
    await page.getByRole("button", {name: "Try again"}).click();
    await expect(page.getByRole("list", {name: "Owners and admins"}).getByRole("listitem")).toHaveCount(1);
    await page.goto(`${server.baseUrl}/review/settings/mcp`);
    await expect(page.getByRole("heading", {level: 1, name: "Connect your AI"})).toBeVisible();
    await page.getByRole("navigation", {name: "Settings"}).getByRole("link", {name: "Overview"}).click();
    await expect(page).toHaveURL(`${server.baseUrl}/review/settings`);
    // A local server has no accounts, so its first page has only the sections.
    await expect(page.getByRole("main").getByRole("link", {name: /^Help/u})).toBeVisible();
    await expect(page.getByRole("region", {name: "Your account"})).toHaveCount(0);
  } finally {
    await stopBrowserFixture(fixture);
  }
});

test("ADM-044-B: the first project has a name in the language of the person, and each screen says Artifact Lib", async ({browser}) => {
  const fixture = await startBrowserFixture(browser, {locale: "pt-BR"});
  const {page, server} = fixture;
  try {
    await publishFiles(fixture, [htmlFile("index.html", "Guia")]);
    await page.goto(server.baseUrl);
    await expect(page.getByRole("link", {name: "Abrir configurações"})).toBeVisible();
    // With a second project, the header has the menu of projects.
    expect(await change(page, "/api/v1/projects", "POST", "Vendas")).toBe(201);
    await page.reload();
    await expect(page.getByRole("button", {name: "Projeto atual: Padrão"})).toBeVisible();
    await expect(page.getByText("Default", {exact: true})).toHaveCount(0);
    await expect(page).toHaveTitle(/Artifact Lib$/u);
    // A search without a result says the same name.
    await page.getByRole("searchbox", {name: "Buscar artefatos"}).fill("horizonte");
    await expect(page.getByText("Nenhum resultado para “horizonte” no projeto Padrão.")).toBeVisible();
    await page.goto(`${server.baseUrl}/review/settings/projects`);
    await expect(page.getByRole("row").filter({hasText: "Padrão"})).toBeVisible();
    await expect(page.getByText("Default", {exact: true})).toHaveCount(0);
  } finally {
    await stopBrowserFixture(fixture);
  }
});

test("ADM-044-F: a name that a person gives is never translated", async ({browser}) => {
  const fixture = await startBrowserFixture(browser, {locale: "pt-BR"});
  const {page, server} = fixture;
  try {
    await page.goto(`${server.baseUrl}/review`);
    await enterLibrary(page);
    await expect(page.getByRole("link", {name: "Abrir configurações"})).toBeVisible();
    expect(await change(page, "/api/v1/projects/prj_default", "PATCH", "Manuais")).toBe(200);
    expect(await change(page, "/api/v1/projects", "POST", "General")).toBe(201);
    await page.goto(`${server.baseUrl}/review/settings/projects`);
    await expect(page.getByRole("row").filter({hasText: "Manuais"})).toBeVisible();
    await expect(page.getByRole("row").filter({hasText: "General"})).toBeVisible();
    await expect(page.getByText("Geral", {exact: true})).toHaveCount(0);
  } finally {
    await stopBrowserFixture(fixture);
  }
});

test("ADM-045-F: a person who signed in is active, one who never did is not called active, and a role is still possible", async ({browser}) => {
  const fixture = await startTeamFixture(browser);
  const {page, server} = fixture;
  try {
    await signIn(fixture);
    await admitToTeam(fixture, "Ada");
    await page.goto(`${server.baseUrl}/review/settings/members`);
    const rowOf = (email: string) => page.getByRole("row").filter({hasText: email});
    await expect(rowOf("ada@example.test").getByText("Has not signed in yet", {exact: true})).toBeVisible();
    await expect(rowOf("ada@example.test").getByText("active", {exact: true})).toHaveCount(0);
    await expect(rowOf("ada@example.test").getByRole("combobox")).toBeEnabled();
    await expect(rowOf("administrator@example.test").getByText("active", {exact: true})).toBeVisible();
    await noViolations(page);
  } finally {
    await stopTeamFixture(fixture);
  }
});
