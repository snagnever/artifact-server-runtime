import {AxeBuilder} from "@axe-core/playwright";
import {expect, type Page, test} from "@playwright/test";
import {z} from "zod";

import {signInAdministrator} from "../support/agent-dispatch.js";
import {publishNew} from "../support/publishing.js";
import {
  type BrowserFixture,
  chooseInMore,
  libraryOf,
  showFrame,
  startBrowserFixture,
  stopBrowserFixture,
} from "./browser-fixture.js";

const projectSchema = z.object({project: z.object({id: z.string()})});
const months = ["July", "August", "September"];
const reportName = (month: string): string => `Monthly sales report of the shop in the center of the city for ${month}`;

let fixture: BrowserFixture;

test.beforeEach(async ({browser}) => {
  fixture = await startBrowserFixture(browser);
});

test.afterEach(async () => stopBrowserFixture(fixture));

/** Call the API as the owner, as another tab does. */
async function callApi(path: string, body: {readonly name?: string} = {}): Promise<Response> {
  const {installation, server} = fixture;
  const cookies = await signInAdministrator(server, installation);
  const response = await fetch(`${server.baseUrl}/api/v1/${path}`, {
    body: JSON.stringify(body),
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
  expect(response.ok).toBe(true);
  return response;
}

async function createProject(name: string): Promise<string> {
  const response = await callApi("projects", {name});
  return projectSchema.parse(await response.json()).project.id;
}

async function publish(name: string, projectId = "prj_default"): Promise<void> {
  await publishNew(fixture.server, fixture.installation, {
    accessSetting: "account_required",
    content: `<!doctype html><title>${name}</title><h1>${name}</h1>`,
    idempotencyKey: `library-${crypto.randomUUID()}`,
    name,
    projectId,
  });
}

/** Publish in order, so that the last one is the first of the list. */
async function publishReports(): Promise<void> {
  await publish(reportName("July"));
  await publish(reportName("August"));
  await publish(reportName("September"));
  await publish("Invitation");
}

async function openLibrary(projectId = "prj_default") {
  const {page, server} = fixture;
  await page.goto(`${server.baseUrl}/review?project=${projectId}`);
  const library = libraryOf(page);
  await expect(library).toBeVisible();
  return library;
}

const noViolations = async (page: Page): Promise<void> => {
  const {violations} = await new AxeBuilder({page}).withTags(["wcag2a", "wcag2aa"]).analyze();
  expect(violations).toEqual([]);
};

test("ADM-036-B: a search without a result names its project, and continues in the other projects", async () => {
  const {page} = fixture;
  const sales = await createProject("Sales");
  await createProject("Empty room");
  await publish("Invitation");
  await publish("Horizon proposal", sales);
  const library = await openLibrary();
  await library.getByRole("searchbox").fill("horizon");
  await expect(library.getByText("No results for “horizon” in the project Default.")).toBeVisible();
  await library.getByRole("button", {name: "Search in all projects"}).click();
  await expect(library.getByRole("searchbox")).toBeFocused();
  const found = library.getByRole("region", {name: "Sales"});
  await expect(found.getByRole("heading", {name: "In the project Sales"})).toBeVisible();
  await expect(library.getByRole("region", {name: "Empty room"})).toHaveCount(0);
  await expect(library.locator(".as-catalog-pagination").getByRole("status")).toContainText("1 artifact");
  await noViolations(page);

  // Another text searches all projects again, and this project comes first.
  await library.getByRole("searchbox").fill("i");
  await expect(library.locator("[data-result]")).toHaveCount(2);
  await expect(library.locator("[data-result]").first()).toContainText("Invitation");
  await library.getByRole("searchbox").fill("horizon");
  await found.getByRole("button", {name: /^Horizon proposal/u}).click();
  await expect(page).toHaveTitle(/^Horizon proposal · Sales/u);
  expect(new URL(page.url()).searchParams.get("project")).toBe(sales);

  // Back returns to the search that found the artifact.
  await page.goBack();
  await expect(library.getByRole("searchbox")).toHaveValue("horizon");
  await expect(found.getByRole("button", {name: /^Horizon proposal/u})).toBeVisible();

  // All artifacts returns to the same search, and not to the other project.
  await found.getByRole("button", {name: /^Horizon proposal/u}).click();
  await expect(page).toHaveTitle(/^Horizon proposal · Sales/u);
  await chooseInMore(page, "All artifacts");
  await expect(library.getByRole("searchbox")).toHaveValue("horizon");
  await expect(found.getByRole("button", {name: /^Horizon proposal/u})).toBeVisible();
  expect(new URL(page.url()).searchParams.get("project")).toBe("prj_default");
  await library.getByRole("button", {name: "Clear search"}).click();
  await expect(library.getByRole("button", {name: /^Invitation/u})).toBeVisible();
  await expect(found).toHaveCount(0);
});

test("ADM-036-F: one project has no wider search, a failed project does not hide the others, and no result is said once", async () => {
  const {page} = fixture;
  await publish("Invitation");
  const library = await openLibrary();
  await library.getByRole("searchbox").fill("horizon");
  await expect(library.getByText("No results for “horizon”.")).toBeVisible();
  await expect(library.getByRole("button", {name: "Search in all projects"})).toHaveCount(0);

  const sales = await createProject("Sales");
  const archive = await createProject("Archive");
  await publish("Horizon proposal", sales);
  await publish("Horizon contract", archive);
  await callApi(`projects/${archive}/archive`);
  await openLibrary();
  const salesList = (url: URL): boolean =>
    url.pathname === "/api/v1/artifacts" && url.searchParams.get("projectId") === sales;
  await page.route(salesList, (route) => route.fulfill({
    json: {error: {code: "RETRY", message: "Interrupted."}}, status: 503,
  }));
  await library.getByRole("searchbox").fill("horizon");
  await library.getByRole("button", {name: "Search in all projects"}).click();
  await expect(library.getByRole("heading", {name: "In the archived project Archive"})).toBeVisible();
  await expect(library.getByRole("alert")).toContainText("The search failed in 1 project.");
  await page.unroute(salesList);
  await library.getByRole("button", {name: "Try again"}).click();
  await expect(library.getByRole("button", {name: /^Horizon proposal/u})).toBeVisible();
  await expect(library.getByRole("alert")).toHaveCount(0);
  await library.getByRole("searchbox").fill("unfindable");
  await expect(library.getByText("No results in the other projects.")).toBeVisible();
  await expect(library.locator("[data-result]")).toHaveCount(0);
});

test("ADM-037-B: the list shows the folders, a folder opens in the list, and Back returns to all artifacts", async () => {
  const {page} = fixture;
  await publishReports();
  await callApi("projects/prj_default/folders", {name: "Reports"});
  await callApi("projects/prj_default/folders", {name: "Clients"});
  const library = await openLibrary();
  const folders = library.getByRole("region", {name: "Folders"});
  await expect(folders.getByRole("listitem")).toHaveText([/^Clients0/u, /^Reports0/u]);

  await library.getByRole("button", {name: "Select artifacts"}).click();
  await library.getByRole("checkbox", {name: /July/u}).click();
  await library.getByRole("button", {name: "Move to a folder"}).click();
  await page.getByRole("dialog").getByRole("button", {name: "Reports"}).click();
  await expect(folders.getByRole("button", {name: /^Reports/u})).toHaveAccessibleName(/1 artifact$/u);
  const moved = library.getByRole("button", {name: /July.*Folder: Reports/u});
  await expect(moved).toContainText("Reports");
  await noViolations(page);

  const all = page.url();
  await folders.getByRole("button", {name: /^Reports/u}).click();
  await expect(library.locator("[data-result]")).toHaveCount(1);
  await expect(library.getByRole("button", {name: "Remove Folder: Reports"})).toBeVisible();
  await expect(folders).toHaveCount(0);
  expect(page.url()).toBe(all);
  await library.locator("[data-result]").click();
  await expect(page).toHaveTitle(/July/u);
  await page.goBack();
  await expect(library.locator("[data-result]")).toHaveCount(1);
  await page.goBack();
  await expect(folders).toBeVisible();
  await expect(library.locator("[data-result]")).toHaveCount(4);
  await page.goForward();
  await expect(library.locator("[data-result]")).toHaveCount(1);

  // The list beside an open artifact has the same folders.
  await page.goBack();
  await library.getByRole("button", {name: /^Invitation/u}).click();
  await showFrame(page);
  const rail = page.getByRole("complementary", {name: "Artifact catalog"});
  await rail.getByRole("region", {name: "Folders"}).getByRole("button", {name: /^Reports/u}).click();
  await expect(rail.locator("[data-result]")).toHaveCount(1);
});

test("ADM-037-F: an empty folder says what to do, a search hides the folders, and an archived project offers no change", async () => {
  const {page} = fixture;
  const sales = await createProject("Sales");
  await publish("Horizon proposal", sales);
  await callApi(`projects/${sales}/folders`, {name: "Clients"});
  const library = await openLibrary(sales);
  const folders = library.getByRole("region", {name: "Folders"});
  await folders.getByRole("button", {name: /^Clients/u}).click();
  await expect(library.getByText("This folder is empty")).toBeVisible();
  await library.getByRole("button", {name: "Show all artifacts"}).click();
  await expect(folders).toBeVisible();
  await library.getByRole("searchbox").fill("horizon");
  await expect(folders).toHaveCount(0);

  // Nobody changes the folders of an archived project.
  await callApi(`projects/${sales}/archive`);
  await openLibrary(sales);
  await expect(folders).toBeVisible();
  await expect(library.getByRole("button", {name: /^Horizon proposal/u})).toBeVisible();
  await expect(library.getByRole("button", {name: "Manage folders"})).toHaveCount(0);
  await expect(library.getByRole("button", {name: "Select artifacts"})).toHaveCount(0);
  // A project without folders shows no empty title.
  await page.goto(`${fixture.server.baseUrl}/review?project=prj_default`);
  await expect(library).toBeVisible();
  await expect(library.getByText("No artifacts yet")).toBeVisible();
  await expect(folders).toHaveCount(0);
});

test("ADM-038-B: a person selects three artifacts, creates a folder for them in one step, and opens it", async () => {
  const {page} = fixture;
  await publishReports();
  const library = await openLibrary();
  await library.getByRole("button", {name: "Select artifacts"}).click();
  await expect(library.locator("[data-result]").first()).toBeFocused();
  await expect(library.getByRole("button", {name: "Move to a folder"})).toBeDisabled();
  await page.keyboard.press("Space");
  await expect(library.getByRole("checkbox", {name: /^Invitation/u})).toBeChecked();
  await page.keyboard.press("Space");

  // The selection stays while the person searches for the next one.
  await library.getByRole("checkbox", {name: /July/u}).click();
  await library.getByRole("searchbox").fill("august");
  await library.getByRole("checkbox", {name: /August/u}).click();
  await library.getByRole("button", {name: "Clear search"}).click();
  await library.getByRole("checkbox", {name: /September/u}).click();
  await expect(library.getByRole("checkbox", {name: /July/u})).toBeChecked();
  await expect(library.getByText("3 artifacts selected")).toBeVisible();
  await noViolations(page);

  await library.getByRole("button", {name: "Move to a folder"}).click();
  await page.getByLabel("New folder name").fill("Reports");
  await page.getByRole("button", {name: "Create and move"}).click();
  await expect(library.getByText("3 artifacts are now in Reports.")).toBeVisible();
  await expect(library.getByRole("checkbox")).toHaveCount(0);
  await expect(library.getByRole("button", {name: "Select artifacts"})).toBeFocused();
  await library.getByRole("button", {name: "Open the folder"}).click();
  await expect(library.locator("[data-result]")).toHaveCount(3);

  // The same way takes an artifact out of its folder.
  await library.getByRole("button", {name: "Select artifacts"}).click();
  await library.getByRole("checkbox", {name: /July/u}).click();
  await library.getByRole("button", {name: "Move to a folder"}).click();
  await page.getByRole("dialog").getByRole("button", {name: "No folder"}).click();
  await expect(library.getByText("1 artifact is now in no folder.")).toBeVisible();
  await expect(library.locator("[data-result]")).toHaveCount(2);
});

test("ADM-038-F: a refused move keeps its artifact selected with its name, and a selection opens nothing", async () => {
  const {page} = fixture;
  await publishReports();
  await callApi("projects/prj_default/folders", {name: "Reports"});
  const library = await openLibrary();
  const address = page.url();
  await library.getByRole("button", {name: "Select artifacts"}).click();
  await expect(page.getByRole("button", {name: /^Open /u})).toHaveCount(0);
  await library.getByRole("checkbox", {name: /July/u}).click();
  await page.keyboard.press("Escape");
  await expect(library.getByRole("checkbox")).toHaveCount(0);
  expect(page.url()).toBe(address);

  await library.getByRole("button", {name: "Select artifacts"}).click();
  await library.getByRole("checkbox", {name: /July/u}).click();
  await library.getByRole("checkbox", {name: /August/u}).click();
  await library.getByRole("button", {name: "Move to a folder"}).click();
  await page.getByLabel("New folder name").fill("reports");
  await page.getByRole("button", {name: "Create and move"}).click();
  await expect(page.getByRole("dialog").getByRole("alert")).toContainText("already has this name");
  await expect(library.getByText("2 artifacts selected")).toBeVisible();

  const id = await library.getByRole("checkbox", {name: /August/u}).evaluate(async (row) => {
    const name = row.querySelector("strong")?.textContent;
    const answer = await fetch("/api/v1/artifacts?projectId=prj_default&limit=25");
    const {artifacts}: {artifacts: {artifact: {id: string; name: string}}[]} = await answer.json();
    return artifacts.find(({artifact}) => artifact.name === name)?.artifact.id ?? "";
  });
  const refused = `**/api/v1/artifacts/${id}/folder?*`;
  await page.route(refused, (route) => route.fulfill({
    json: {error: {code: "RETRY", message: "Interrupted."}}, status: 503,
  }));
  await page.getByRole("dialog").getByRole("button", {name: "Reports"}).click();
  await expect(library.getByText("1 artifact is now in Reports.")).toBeVisible();
  await expect(library.getByRole("alert")).toHaveText(`These artifacts did not move: ${reportName("August")}`);
  await expect(library.getByRole("checkbox", {name: /August/u})).toBeChecked();
  await expect(library.getByRole("checkbox", {name: /July/u})).not.toBeChecked();
  await page.unroute(refused);
  await library.getByRole("button", {name: "Move to a folder"}).click();
  await page.getByRole("dialog").getByRole("button", {name: "Reports"}).click();
  await expect(library.getByRole("checkbox")).toHaveCount(0);
  await expect(library.getByRole("alert")).toHaveCount(0);
  await expect(library.getByRole("region", {name: "Folders"}).getByRole("button", {name: /^Reports/u}))
    .toHaveAccessibleName(/2 artifacts$/u);
});

test("ADM-039-B: names that differ only at their end are complete in the library and in the list beside the page", async () => {
  const {page} = fixture;
  await publishReports();
  const library = await openLibrary();
  const complete = async (list: ReturnType<typeof libraryOf>): Promise<void> => {
    const names = list.locator("[data-result] strong").filter({hasText: "Monthly"});
    await expect(names).toHaveText(months.toReversed().map(reportName));
    // Without its limit of lines, a name that was cut would be higher.
    expect(await names.evaluateAll((all: HTMLElement[]) =>
      all.filter((name) => {
        const shown = name.offsetHeight;
        name.style.webkitLineClamp = "none";
        return name.offsetHeight > shown;
      }).length
    )).toBe(0);
  };
  await complete(library);
  await library.getByRole("button", {name: /^Invitation/u}).click();
  await showFrame(page);
  await complete(page.getByRole("complementary", {name: "Artifact catalog"}));
});

test("ADM-039-F: the search has one button that clears it, and a new folder puts no Delete under Create", async () => {
  const {page} = fixture;
  await publish("Invitation");
  await callApi("projects/prj_default/folders", {name: "Reports"});
  const library = await openLibrary();
  const search = library.getByRole("searchbox");
  await search.fill("invitation");
  const field = await search.boundingBox();
  // The browser draws its own X at the end of the field.
  await search.click({position: {x: (field?.width ?? 0) - 7, y: (field?.height ?? 0) / 2}});
  await expect(search).toHaveValue("invitation");
  await library.getByRole("button", {name: "Clear search"}).click();
  await expect(search).toHaveValue("");

  await library.getByRole("button", {name: "Manage folders"}).click();
  const dialog = page.getByRole("dialog", {name: "Folders"});
  const create = dialog.getByRole("button", {name: "Create"});
  await dialog.getByLabel("New folder name").fill("Clients");
  await dialog.evaluate((node) => Promise.all(node.getAnimations().map(({finished}) => finished)));
  const before = await create.boundingBox();
  if (before === null) throw new Error("The dialog has no Create button.");
  await create.click();
  await expect(dialog.getByLabel("Name of folder Clients")).toBeVisible();
  expect(await create.boundingBox()).toEqual(before);
  // A second click at the same place reaches no other control.
  await page.mouse.click(before.x + before.width / 2, before.y + before.height / 2);
  await expect(dialog.getByRole("button", {name: /^Confirm/u})).toHaveCount(0);
  await expect(dialog.getByRole("button", {name: /^Delete folder/u})).toHaveCount(2);
});

test("ADM-039-F: on a phone, the search has room for its text", async () => {
  const {page} = fixture;
  await publish("Invitation");
  await createProject("Sales");
  await page.setViewportSize({height: 915, width: 412});
  const library = await openLibrary();
  const search = library.getByRole("searchbox");
  const settings = page.getByRole("link", {name: "Open settings"});
  await expect(settings).toBeVisible();
  await search.fill("invitation");
  await expect(settings).toBeHidden();
  expect((await search.boundingBox())?.width ?? 0).toBeGreaterThan(110);
  expect(await search.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
  await library.getByRole("button", {name: "Clear search"}).click();
  await search.blur();
  await expect(settings).toBeVisible();
});
