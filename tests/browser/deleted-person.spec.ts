import path from "node:path";
import {DatabaseSync} from "node:sqlite";

import {expect, test} from "@playwright/test";

import {RestrictedAccessClient} from "../support/restricted-access.js";
import {localLogin, startBrowserFixture, stopBrowserFixture} from "./browser-fixture.js";
import {createThreadOverApi} from "./comment-api.js";

test("the work of a person who deleted the account shows a deleted person in the language of the reader", async ({browser}) => {
  const fixture = await startBrowserFixture(browser, {locale: "pt-BR"});
  try {
    const client = await RestrictedAccessClient.start(fixture.server, fixture.installation);
    const ada = await client.member("Ada", "ada@example.test");
    const {artifact} =
      await client.publish(ada, fixture.installation, "Report", "account_required");
    await createThreadOverApi(fixture, {
      artifactId: artifact.id,
      body: "The comment stays",
      idempotencyKey: "deleted-person-comment",
      versionId: artifact.currentVersionId,
    });
    // The workspace service leaves these rows after the deletion of an account.
    const database = new DatabaseSync(
      path.join(fixture.installation.dataDirectory, "artifact-server.db"),
    );
    try {
      database.exec(`
        UPDATE comment_threads SET author_display_name = 'Deleted person',
          author_principal_id = 'member_00000000-0000-4000-8000-000000000001';
        UPDATE artifacts SET owner_principal_id = 'member_00000000-0000-4000-8000-000000000001';
      `);
    } finally {
      database.close();
    }

    const {page} = fixture;
    await localLogin(fixture);
    await page.goto(`${fixture.server.baseUrl}/review?${new URLSearchParams({
      artifact: artifact.id,
      project: "prj_default",
    })}`);
    await expect(page.locator("strong").getByText("Pessoa excluída", {exact: true}))
      .toBeVisible();
    await page.getByRole("tab", {name: "Detalhes"}).click();
    await expect(page.locator(".as-owner__name")).toHaveText("Pessoa excluída");
  } finally {
    await stopBrowserFixture(fixture);
  }
});
