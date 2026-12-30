import {mkdtemp, rm, writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import path from "node:path";

import {afterEach, beforeEach, describe, expect, test} from "vitest";
import {z} from "zod";

import {
  errorSchema,
  type KeyActor,
  type RequestBody,
  RestrictedAccessClient,
  type TestArtifact,
} from "../support/restricted-access.js";
import {
  createTestInstallation,
  removeTestInstallation,
  type RunningTestServer,
  startTestServer,
  type TestInstallation,
} from "../support/runtime-harness.js";

const declaration = {
  data: {
    collections: {
      news: {read: "public", write: "manager"},
      votes: {read: "member", write: "member"},
    },
    personal: true,
  },
  version: 1,
};
const pageSchema = z.object({
  documents: z.array(z.object({id: z.string()}).loose()),
  nextCursor: z.string().nullable(),
}).strict();

describe("documents of a public artifact without an account", () => {
  let installation: TestInstallation;
  let server: RunningTestServer;
  let webAssetsRoot: string;
  let client: RestrictedAccessClient;
  let owner: KeyActor;
  let artifact: TestArtifact;
  let versionUrl: string;

  beforeEach(async () => {
    installation = await createTestInstallation();
    webAssetsRoot = await mkdtemp(path.join(tmpdir(), "artifact-server-public-"));
    await writeFile(path.join(webAssetsRoot, "public-view.html"), "<!doctype html>");
    server = await startTestServer(installation, {webAssetsRoot});
    client = await RestrictedAccessClient.start(server, installation);
    owner = await client.member("Ada", "ada@example.test");
    ({artifact, versionUrl} =
      await client.publish(owner, installation, "News", "public_link"));
  });

  afterEach(async () => {
    await server.stop();
    await removeTestInstallation(installation);
    await rm(webAssetsRoot, {force: true, recursive: true});
  });

  const declare = async (target: TestArtifact, next: RequestBody | null): Promise<void> => {
    const response = await client.api(
      owner,
      "PUT",
      `/api/v1/artifacts/${target.id}/runtime`,
      {declaration: next, expectedCurrentVersionId: target.currentVersionId},
    );
    expect(response.status).toBe(200);
  };

  const write = async (target: TestArtifact, collection: string, id: string): Promise<void> => {
    const response = await client.api(
      owner,
      "PUT",
      `/api/v1/artifacts/${target.id}/data/shared/${collection}/${id}`,
      {expectedRevision: 0, value: {title: id}},
    );
    expect(response.status).toBe(200);
  };

  const readPublicly = (target: string, headers: Record<string, string> = {}) =>
    fetch(new URL(`/api/v1/public/artifacts/${target}`, server.baseUrl), {headers});

  const open = (target: string) =>
    fetch(new URL(target, server.baseUrl), {redirect: "manual"});

  test("RTM-007: a public collection has pages, and a credential changes no answer", async () => {
    await declare(artifact, declaration);
    await Promise.all(["a", "b", "c"].map((id) => write(artifact, "news", id)));
    const collection = `${artifact.id}/data/shared/news`;
    const first = await readPublicly(`${collection}?limit=2`);
    expect(first.headers.get("cache-control")).toBe("private, no-store");
    const {documents, nextCursor} = pageSchema.parse(await first.json());
    expect(documents.map(({id}) => id)).toEqual(["a", "b"]);
    const second = pageSchema.parse(
      await (await readPublicly(`${collection}?limit=2&cursor=${nextCursor}`)).json(),
    );
    expect(second.documents.map(({id}) => id)).toEqual(["c"]);
    expect(second.nextCursor).toBeNull();

    const document = await (await readPublicly(`${collection}/a`)).json();
    expect(document).toEqual({
      author: expect.stringMatching(/^vis_/u),
      collection: "news",
      createdAt: expect.any(String),
      id: "a",
      revision: expect.any(Number),
      updatedAt: expect.any(String),
      value: {title: "a"},
    });
    const votes = `${artifact.id}/data/shared/votes`;
    const refusals = await Promise.all([
      readPublicly(votes),
      readPublicly(votes, {Authorization: `Bearer ${owner.token}`}),
    ]);
    expect(refusals.map(({status}) => status)).toEqual([403, 403]);
    expect(await Promise.all(refusals.map(async (refusal) =>
      errorSchema.parse(await refusal.json()).error.code
    ))).toEqual(["DATA_ACCESS_DENIED", "DATA_ACCESS_DENIED"]);
    const invalid = await Promise.all([
      `${collection}?limit=201`,
      `${collection}/${encodeURIComponent("../a")}`,
      `${artifact.id}/data/shared/News`,
    ].map((target) => readPublicly(target)));
    expect(invalid.every(({status}) => status >= 400 && status < 500)).toBe(true);
  });

  test("RTM-007: no route without an account writes, lists collections, or reads a personal area", async () => {
    await declare(artifact, declaration);
    await write(artifact, "news", "a");
    const root = `/api/v1/public/artifacts/${artifact.id}`;
    const attempts = await Promise.all([
      ...["PUT", "PATCH", "DELETE", "POST"].map((method) =>
        client.api(null, method, `${root}/data/shared/news/a`)
      ),
      client.api(null, "GET", `${root}/data/shared`),
      client.api(null, "GET", `${root}/data/personal/drafts`),
      client.api(null, "GET", `${root}/runtime`),
      client.api(null, "GET", `/api/v1/artifacts/${artifact.id}/data/shared/news`),
    ]);
    expect(attempts.map(({status}) => status)).toEqual(attempts.map(() => 401));
    expect((await readPublicly(`${artifact.id}/data/shared/news/a`)).status).toBe(200);
  });

  test("RTM-007: an artifact that is not public answers as an unknown artifact", async () => {
    const hidden = await Promise.all(
      (["account_required", "restricted"] as const).map(async (access) => {
        const published = await client.publish(owner, installation, access, access);
        await declare(published.artifact, declaration);
        await write(published.artifact, "news", "a");
        return published.artifact.id;
      }),
    );
    const answersFor = (id: string) => Promise.all([
      readPublicly(id),
      readPublicly(`${id}/data/shared/news`),
      readPublicly(`${id}/data/shared/news/a`),
      open(`/view/${id}`),
    ].map(async (pending) => {
      const response = await pending;
      return {body: await response.text(), status: response.status};
    }));
    const unknown = await answersFor(`art_${crypto.randomUUID()}`);
    expect(unknown.map(({status}) => status)).toEqual([404, 404, 404, 404]);
    expect(await Promise.all(hidden.map(answersFor))).toEqual([unknown, unknown]);
  });

  test("RTM-007: a public link opens the viewer only while the declaration has a part that the viewer or a signed-in person can use", async () => {
    const links = [`/artifacts/${artifact.id}`, `/review/${artifact.id}`, `/view/${artifact.id}`];
    const destinations = async (): Promise<(string | null)[]> =>
      (await Promise.all(links.map(open))).map(({headers}) => headers.get("location"));
    expect(await destinations()).toEqual([versionUrl, versionUrl, versionUrl]);

    const {news, votes} = declaration.data.collections;
    const viewer = new URL(`/view/${artifact.id}`, server.baseUrl).toString();
    await declare(artifact, {data: {collections: {votes}}, version: 1});
    expect(await destinations()).toEqual([viewer, viewer, null]);
    expect(await (await readPublicly(artifact.id)).json()).toMatchObject({
      reviewUrl: expect.stringContaining(`/review?artifact=${artifact.id}&`),
    });

    await declare(artifact, {data: {collections: {news}}, version: 1});
    expect(await destinations()).toEqual([viewer, viewer, null]);
    const shown = await open(`/view/${artifact.id}`);
    expect(shown.status).toBe(200);
    const {hostname} = new URL(versionUrl);
    expect(Object.fromEntries(shown.headers)).toMatchObject({
      "cache-control": "no-store",
      "content-security-policy": expect.stringContaining(
        `; frame-src http://${hostname}:* https://${hostname}; `,
      ),
      "x-robots-tag": "noindex, nofollow",
    });
    expect(await (await readPublicly(artifact.id)).json())
      .toEqual({
        capabilities: [],
        id: artifact.id,
        name: "News",
        opensAsOwner: true,
        pageUrl: versionUrl,
        reportUrl: null,
        reviewUrl: null,
      });
  });

  test("RTM-007: the answer names the owner only for a direct request to a local server", async () => {
    const opensAsOwner = async (headers: Record<string, string>): Promise<boolean> => {
      const response = await fetch(
        `${server.baseUrl}/api/v1/public/artifacts/${artifact.id}`,
        {headers},
      );
      expect(response.status).toBe(200);
      return z.object({opensAsOwner: z.boolean()}).parse(await response.json()).opensAsOwner;
    };
    expect(await opensAsOwner({})).toBe(true);
    expect(await Promise.all([
      {Forwarded: "for=203.0.113.9"},
      {"X-Forwarded-For": "203.0.113.9"},
      {"X-Forwarded-Host": "artifacts.example.test"},
      {"X-Forwarded-Proto": "https"},
      {"X-Real-IP": "203.0.113.9"},
    ].map(opensAsOwner))).toEqual([false, false, false, false, false]);
  });
});
