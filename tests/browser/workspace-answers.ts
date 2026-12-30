import type {Page} from "@playwright/test";
import {z} from "zod";

const sessionSchema = z.object({capabilities: z.object({}).loose()}).loose();

interface WorkspaceAnswer {
  readonly current: boolean;
  readonly enterUrl: string;
  readonly name: string;
  readonly title: string;
}

/** Answer as a workspace of the workspace service, which needs Postgres. */
export async function serveWorkspaces(
  page: Page,
  workspaces: readonly WorkspaceAnswer[],
): Promise<void> {
  await page.route("**/api/v1/session", async (route) => {
    const response = await route.fetch();
    if (!response.ok()) {
      await route.fulfill({response});
      return;
    }
    const session = sessionSchema.parse(await response.json());
    await route.fulfill({
      json: {...session, capabilities: {...session.capabilities, workspaces: true}},
      response,
    });
  });
  await page.route("**/api/v1/workspaces", (route) => route.fulfill({
    json: {accountUrl: "https://account.example.com/", workspaces},
  }));
}
