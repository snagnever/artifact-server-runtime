import {afterEach, beforeEach, describe, expect, test} from "vitest";
import {z} from "zod";

import {insertMemberSession, setMemberStatusInStorage} from "../support/member-session.js";
import {
  type Actor,
  type BrowserActor,
  errorSchema,
  type KeyActor,
  RestrictedAccessClient,
  type TestArtifact,
} from "../support/restricted-access.js";
import {
  createTestInstallation,
  fetchVersion,
  removeTestInstallation,
  type RunningTestServer,
  startTestServer,
  type TestInstallation,
} from "../support/runtime-harness.js";

const inventoryPath = "/api/v1/administration/public-links";
const inventorySchema = z.object({
  publicLinks: z.array(z.object({
    artifact: z.object({id: z.string()}).loose(),
    opensPublicly: z.boolean(),
  }).loose()),
}).loose();
const blockedSchema = z.object({
  blockedLinks: z.array(z.object({
    artifactId: z.string(),
    artifactName: z.string(),
    blockedAt: z.iso.datetime(),
    projectId: z.string(),
    projectName: z.string(),
    source: z.enum(["administrator", "service"]),
  }).strict()),
  nextCursor: z.string().nullable(),
}).strict();
const removalSchema = z.object({
  summary: z.object({failed: z.number(), succeeded: z.number()}).loose(),
}).loose();

interface PublicPage {
  readonly artifact: TestArtifact;
  readonly versionUrl: string;
}

describe("the control of public links", () => {
  let client: RestrictedAccessClient;
  let installation: TestInstallation;
  let server: RunningTestServer;

  beforeEach(async () => {
    installation = await createTestInstallation();
    server = await startTestServer(installation);
    client = await RestrictedAccessClient.start(server, installation);
  });

  afterEach(async () => {
    await server.stop();
    await removeTestInstallation(installation);
  });

  test("AUTH-046-B: an admin closes a public link, keeps it closed, and later allows a new one", async () => {
    const author = await person("Author", "author@example.test");
    const page = await publicPage(author.key, "Launch");
    const other = await publicPage(author.key, "Other page");
    await expectPublic(page, true);

    expect(await close(page, true)).toEqual({failed: 0, succeeded: 1});
    await expectPublic(page, false);
    await expectPublic(other, true);
    expect(await blocked()).toMatchObject([{
      artifactId: page.artifact.id,
      artifactName: "Launch",
      projectId: page.artifact.projectId,
      source: "administrator",
    }]);
    // The author still reads and changes the page.
    expect(await client.read(author.browser, page.artifact.id))
      .toMatchObject({accessSetting: "account_required"});
    expect((await setAccess(author.browser, page, "restricted")).status).toBe(200);

    // The end of the block does not open the link. The author does.
    expect((await unblock(client.administrator, page)).status).toBe(204);
    expect(await blocked()).toEqual([]);
    await expectPublic(page, false);
    expect((await setAccess(author.browser, page, "public_link")).status).toBe(200);
    await expectPublic(page, true);

    // Without the block, the author opens the link again at once.
    expect(await close(other, false)).toEqual({failed: 0, succeeded: 1});
    expect(await blocked()).toEqual([]);
    expect((await setAccess(author.browser, other, "public_link")).status).toBe(200);
  });

  test("AUTH-046-F: nobody opens a blocked link, and only an admin controls the blocks", async () => {
    const author = await person("Author", "author@example.test");
    const page = await publicPage(author.key, "Launch");
    expect(await close(page, true)).toEqual({failed: 0, succeeded: 1});

    for (const actor of [author.browser, author.key, client.administrator]) {
      // eslint-disable-next-line no-await-in-loop -- Each actor is one attempt.
      const refused = await setAccess(actor, page, "public_link");
      expect(refused.status).toBe(403);
      // eslint-disable-next-line no-await-in-loop -- Read the answer of this attempt.
      expect(errorSchema.parse(await refused.json()).error).toMatchObject({
        code: "PUBLIC_LINK_BLOCKED",
        message: "An admin blocked the public link of this artifact.",
      });
    }
    const byTool = await client.mcp(author.key, "artifact_set_visibility", {
      accessSetting: "public_link",
      artifactId: page.artifact.id,
      expectedCurrentVersionId: page.artifact.currentVersionId,
      idempotencyKey: crypto.randomUUID(),
      projectId: page.artifact.projectId,
    });
    expect(byTool.isError).toBe(true);
    expect(JSON.stringify(byTool.structured)).toContain("PUBLIC_LINK_BLOCKED");
    await expectPublic(page, false);

    // Neither the author nor a key ends the block or reads the list.
    for (const actor of [author.browser, author.key]) {
      // eslint-disable-next-line no-await-in-loop -- Each actor is one attempt.
      expect((await unblock(actor, page)).status).toBe(403);
      // eslint-disable-next-line no-await-in-loop -- Each actor is one attempt.
      expect((await client.api(actor, "GET", `${inventoryPath}/blocked`)).status).toBe(403);
    }
    expect(await blocked()).toHaveLength(1);
    const unknown = {...page, artifact: {...page.artifact, id: "art_unknown"}};
    expect((await unblock(client.administrator, unknown)).status).toBe(404);
  });

  test("AUTH-047-B: the public pages of a deactivated person are offline and return with the person or with a new owner", async () => {
    const author = await person("Author", "author@example.test");
    const colleague = await person("Colleague", "colleague@example.test");
    const page = await publicPage(author.key, "Launch");
    const moved = await publicPage(author.key, "Handover");
    const kept = await publicPage(colleague.key, "Colleague page");
    expect(await opensPublicly(page)).toBe(true);

    await setStatus(author.id, "deactivate");
    await expectPublic(page, false);
    await expectPublic(moved, false);
    await expectPublic(kept, true);
    // The inventory still has the page, with its state.
    expect(await opensPublicly(page)).toBe(false);
    expect(await opensPublicly(kept)).toBe(true);
    // The people of the installation still open the page.
    expect(await client.read(colleague.browser, page.artifact.id))
      .toMatchObject({accessSetting: "public_link"});

    const transferred = await client.api(
      client.administrator,
      "PUT",
      `/api/v1/artifacts/${moved.artifact.id}/owner?projectId=${moved.artifact.projectId}`,
      {
        expectedCurrentVersionId: moved.artifact.currentVersionId,
        ownerPrincipalId: colleague.id,
      },
    );
    expect(transferred.status).toBe(200);
    await expectPublic(moved, true);

    await setStatus(author.id, "activate");
    await expectPublic(page, true);
    expect(await opensPublicly(page)).toBe(true);
  });

  test("AUTH-047-F: another replica that deactivates the person also takes the pages offline, and no cache keeps them", async () => {
    const author = await person("Author", "author@example.test");
    const colleague = await person("Colleague", "colleague@example.test");
    const page = await publicPage(author.key, "Launch");
    expect((await fetchVersion(server, page.versionUrl)).headers.get("cache-control"))
      .toContain("no-cache");
    setMemberStatusInStorage(installation, author.id, "inactive");
    await expectPublic(page, false);
    const forViewer = await client.api(
      null, "GET", `/api/v1/public/artifacts/${page.artifact.id}`,
    );
    expect(forViewer.status).toBe(404);
    // A member reads the same file, and the answer stays private.
    const opened = await client.api(
      colleague.browser,
      "POST",
      `/api/v1/artifacts/${page.artifact.id}/content-sessions?projectId=${page.artifact.projectId}`,
    );
    expect(opened.status).toBe(201);
    const {bootstrapUrl} = z.object({bootstrapUrl: z.url()}).loose()
      .parse(await opened.json());
    const cookie = (await fetchVersion(server, bootstrapUrl)).headers.getSetCookie()[0];
    const file = await fetchVersion(server, page.versionUrl, "GET", {
      Cookie: cookie?.split(";")[0] ?? "",
    });
    expect(file.status).toBe(200);
    expect(file.headers.get("cache-control")).toContain("private");
  });

  /** Admit one member with a browser session and a key. */
  async function person(displayName: string, email: string) {
    const key = await client.member(displayName, email);
    const id = z.string().parse(key.memberId);
    const browser: BrowserActor = {
      cookies: insertMemberSession(installation, id),
      id,
    };
    return {browser, id, key};
  }

  function publicPage(author: KeyActor, name: string): Promise<PublicPage> {
    return client.publish(author, installation, name, "public_link");
  }

  async function close({artifact}: PublicPage, block: boolean) {
    const response = await client.api(
      client.administrator,
      "POST",
      `${inventoryPath}/make-private`,
      {
        block,
        items: [{
          artifactId: artifact.id,
          expectedCurrentVersionId: artifact.currentVersionId,
          idempotencyKey: crypto.randomUUID(),
          projectId: artifact.projectId,
        }],
      },
    );
    const {failed, succeeded} = removalSchema.parse(await response.json()).summary;
    return {failed, succeeded};
  }

  function unblock(actor: Actor, {artifact}: PublicPage): Promise<Response> {
    return client.api(actor, "POST", `${inventoryPath}/unblock`, {
      artifactId: artifact.id,
      projectId: artifact.projectId,
    });
  }

  async function blocked() {
    const response = await client.api(
      client.administrator, "GET", `${inventoryPath}/blocked`,
    );
    return blockedSchema.parse(await response.json()).blockedLinks;
  }

  function setAccess(
    actor: Actor,
    {artifact}: PublicPage,
    accessSetting: TestArtifact["accessSetting"],
  ): Promise<Response> {
    return client.api(
      actor,
      "PATCH",
      `/api/v1/artifacts/${artifact.id}/access?projectId=${artifact.projectId}`,
      {accessSetting, expectedCurrentVersionId: artifact.currentVersionId},
    );
  }

  async function setStatus(memberId: string, change: "activate" | "deactivate") {
    const response = await client.api(
      client.administrator, "POST", `/api/v1/members/${memberId}/${change}`,
    );
    expect(response.status).toBe(200);
  }

  async function opensPublicly({artifact}: PublicPage) {
    const response = await client.api(client.administrator, "GET", inventoryPath);
    return inventorySchema.parse(await response.json()).publicLinks
      .find((link) => link.artifact.id === artifact.id)?.opensPublicly;
  }

  /** Try the public link and the address of the version without an account. */
  async function expectPublic({artifact, versionUrl}: PublicPage, isPublic: boolean) {
    const link = await fetch(`${server.baseUrl}/artifacts/${artifact.id}`, {
      redirect: "manual",
    });
    const version = await fetchVersion(server, versionUrl);
    expect([link.status, version.status]).toEqual(isPublic ? [302, 200] : [401, 401]);
  }
});
