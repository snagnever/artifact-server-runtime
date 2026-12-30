import {readFile} from "node:fs/promises";

import {expect, test} from "@playwright/test";

import type {PublishResponse} from "../support/publishing.js";
import type {RequestBody} from "../support/restricted-access.js";
import {
  type BrowserFixture,
  chooseInHeader,
  startBrowserFixture,
  stopBrowserFixture,
} from "./browser-fixture.js";
import {htmlPage, PageDataFixture} from "./page-data-fixture.js";

const declaration = {
  data: {
    collections: {
      guests: {read: "member", write: "member"},
      votes: {read: "member", write: "author"},
    },
    personal: true,
  },
  version: 1,
};

test.describe("the stored data of a page in Review", () => {
  let fixture: BrowserFixture;
  let pages: PageDataFixture;

  test.beforeEach(async ({browser}) => {
    fixture = await startBrowserFixture(browser);
    pages = await PageDataFixture.start(fixture);
  });

  test.afterEach(async () => {
    await stopBrowserFixture(fixture);
  });

  async function publishWithData(): Promise<PublishResponse> {
    const published = await pages.publish(
      [htmlPage("index.html", "<title>Party</title><h1>Party</h1>")],
      declaration,
    );
    const ben = await pages.client.member("Ben Guest", "ben@example.test");
    const write = async (path: string, value: RequestBody): Promise<void> => {
      const response = await pages.client.api(
        ben, "PUT", `/api/v1/artifacts/${published.artifact.id}/data/${path}`,
        {expectedRevision: 0, value},
      );
      expect(response.status).toBe(200);
    };
    await write("shared/guests/ana", {coming: true, name: "Ana", people: 2});
    await write("shared/guests/leo", {coming: false, name: "Leo", people: 1});
    await write("shared/votes/ben", {choice: "soup"});
    await write("personal/drafts/note", {text: "Private words"});
    return published;
  }

  async function openData(published: PublishResponse): Promise<void> {
    await pages.open(published);
    await fixture.page.getByRole("tab", {name: "Data"}).click();
  }

  test("RTM-036: an administrator sees, downloads, changes, and deletes the records after a confirmation", async () => {
    const {page} = fixture;
    const published = await publishWithData();
    await openData(published);
    await expect(page.getByText("The page keeps 3 records.")).toBeVisible();
    await page.getByRole("button", {name: "See data"}).click();
    const dialog = page.getByRole("dialog", {name: "Page data"});
    await expect(dialog.getByRole("row")).toHaveCount(3);
    await expect(dialog.getByRole("row", {name: /Leo/u})).toContainText("Person 1");
    await expect(dialog.getByRole("row", {name: /Leo/u}).getByRole("cell", {name: "No"})).toBeVisible();
    await expect(dialog).toContainText("Personal data is not here");
    await expect(dialog).not.toContainText("Private words");

    const [download] = await Promise.all([
      page.waitForEvent("download"),
      dialog.getByRole("button", {name: "Download spreadsheet (CSV)"}).click(),
    ]);
    expect(download.suggestedFilename()).toMatch(/ - guests\.csv$/u);
    expect(await readFile(await download.path(), "utf8")).toContain("true,Ana,2,ana,");
    await expect(dialog.getByRole("status")).toHaveText("The file has 2 records.");

    await dialog.getByRole("row", {name: /Leo/u}).getByRole("button", {name: "Edit"}).click();
    await expect(dialog.getByRole("heading", {name: "Edit record"})).toBeFocused();
    await expect(dialog.getByRole("button", {name: "Continue"})).toBeDisabled();
    await dialog.getByLabel("people").fill("many");
    await dialog.getByRole("button", {name: "Continue"}).click();
    await expect(dialog.getByRole("alert")).toHaveText("Write a number.");
    await dialog.getByLabel("people").fill("4");
    await dialog.getByLabel("coming").selectOption("Yes");
    await dialog.getByRole("button", {name: "Continue"}).click();
    await expect(dialog.getByRole("heading", {name: "Save these changes?"})).toBeVisible();
    // Nothing is stored before the confirmation.
    expect(JSON.stringify(await pages.documents(published, "guests"))).toContain('"people":1');
    await dialog.getByRole("button", {exact: true, name: "Save"}).click();
    await expect(dialog.getByRole("row", {name: /Leo/u})).toContainText("4");
    expect(await pages.documents(published, "guests")).toContainEqual(
      expect.objectContaining({id: "leo", value: {coming: true, name: "Leo", people: 4}}),
    );

    await dialog.getByRole("row", {name: /Ana/u}).getByRole("button", {name: "Delete"}).click();
    await dialog.getByRole("button", {name: "Delete record"}).click();
    await expect(dialog.getByRole("row")).toHaveCount(2);
    expect(await pages.documents(published, "guests")).toHaveLength(1);

    await dialog.getByRole("combobox", {name: "List"}).selectOption("votes");
    await expect(dialog.getByText("Only the person who wrote a record can change it.")).toBeVisible();
    await expect(dialog.getByRole("button", {name: "Edit"})).toHaveCount(0);
    await expect(dialog.getByRole("button", {name: "Delete"})).toHaveCount(1);
  });

  test("ADM-049-B: on a phone, the panel names each record and the table keeps its controls in view", async () => {
    const {page} = fixture;
    const published = await publishWithData();
    await openData(published);
    // The first field of a guest is a choice, and "No" is not a name.
    const guests = page.locator(".as-data-records").first().getByRole("listitem");
    await expect(guests.locator("strong")).toHaveText(["Ana", "Leo"]);
    await expect(guests.last()).toContainText("coming: No");
    await page.setViewportSize({height: 915, width: 412});
    await pages.open(published);
    await chooseInHeader(page, "Page data");
    await page.getByRole("button", {name: "See data"}).click();
    const dialog = page.getByRole("dialog", {name: "Page data"});
    const remove = dialog.getByRole("row", {name: /Leo/u}).getByRole("button", {name: "Delete"});
    await expect(remove).toBeInViewport({ratio: 1});
    await remove.click();
    await dialog.getByRole("button", {name: "Delete record"}).click();
    await expect(dialog.getByRole("row")).toHaveCount(2);
  });

  test("ADM-049-F: a record without a text has its first value as the name, and a wide window has no control over a value", async () => {
    const {page} = fixture;
    const published = await pages.publish(
      [htmlPage("index.html", "<title>Scores</title><h1>Scores</h1>")],
      {data: {collections: {scores: {read: "member", write: "member"}}}, version: 1},
    );
    const response = await pages.client.api(
      await pages.client.member("Ben Guest", "ben@example.test"), "PUT",
      `/api/v1/artifacts/${published.artifact.id}/data/shared/scores/first`,
      {expectedRevision: 0, value: {points: 7, won: true}},
    );
    expect(response.status).toBe(200);
    await openData(published);
    await expect(page.locator(".as-data-records strong")).toHaveText(["7"]);
    await page.getByRole("button", {name: "See data"}).click();
    const row = page.getByRole("dialog", {name: "Page data"}).getByRole("row", {name: /Person 1/u});
    const time = await row.locator("time").boundingBox();
    const actions = await row.locator(".as-stored-data__actions").boundingBox();
    if (time === null || actions === null) throw new Error("The row has no time or no controls.");
    expect(time.x + time.width).toBeLessThanOrEqual(actions.x);
  });

  test("RTM-036: a change of another person stops an old edit, and a member does not see the data", async () => {
    const {page} = fixture;
    const published = await publishWithData();
    await openData(published);
    await page.getByRole("button", {name: "See data"}).click();
    const dialog = page.getByRole("dialog", {name: "Page data"});
    await dialog.getByRole("row", {name: /Leo/u}).getByRole("button", {name: "Edit"}).click();
    await dialog.getByLabel("name").fill("Leonardo");
    const changed = await pages.client.api(
      pages.client.administrator, "PUT",
      `/api/v1/artifacts/${published.artifact.id}/stored-data/records?collection=guests&documentId=leo`,
      {expectedRevision: 2, value: {coming: true, name: "Leo B.", people: 1}},
    );
    expect(changed.status).toBe(200);
    await dialog.getByRole("button", {name: "Continue"}).click();
    await dialog.getByRole("button", {exact: true, name: "Save"}).click();
    await expect(dialog.getByRole("alert")).toContainText("This record changed");
    await dialog.getByRole("button", {name: "Back"}).click();
    await dialog.getByRole("button", {name: "Cancel"}).click();
    await dialog.getByRole("button", {name: "Reload"}).click();
    await expect(dialog.getByRole("row", {name: /Leo B\./u})).toBeVisible();

    await pages.signIn("Cara Member", "cara@example.test");
    await pages.open(published);
    await page.getByRole("tab", {name: "Details"}).click();
    await expect(page.getByRole("heading", {name: "Page permission"})).toBeVisible();
    await expect(page.getByRole("tab", {name: "Data"})).toHaveCount(0);
  });

  test("RTM-036: a list with more than one page shows more records, and a download has all of them", async () => {
    const {page} = fixture;
    const published = await pages.publish([htmlPage("index.html", "<h1>Many</h1>")], declaration);
    const ben = await pages.client.member("Ben Guest", "ben@example.test");
    for (let batch = 0; batch < 5; batch += 1) {
      // The server applies the batches of one person in order.
      // oxlint-disable-next-line no-await-in-loop
      const response = await pages.client.api(
        ben, "POST", `/api/v1/artifacts/${published.artifact.id}/data/batch`,
        {writes: Array.from({length: 50}, (_, index) => ({
          collection: "guests", documentId: `guest-${batch * 50 + index}`, expectedRevision: 0,
          op: "set", scope: "shared", value: {name: `Guest ${batch * 50 + index}`},
        }))},
      );
      expect(response.status).toBe(200);
    }
    await openData(published);
    await page.getByRole("button", {name: "See data"}).click();
    const dialog = page.getByRole("dialog", {name: "Page data"});
    await expect(dialog.getByText("200 of 250 records.")).toBeVisible();
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      dialog.getByRole("button", {name: "Download JSON"}).click(),
    ]);
    expect(JSON.parse(await readFile(await download.path(), "utf8"))).toHaveLength(250);
    await dialog.getByRole("button", {name: "Show more"}).click();
    await expect(dialog.getByRole("row")).toHaveCount(251);
    await expect(dialog.getByRole("button", {name: "Show more"})).toHaveCount(0);
  });
});
