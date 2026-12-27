import {mkdtemp, rm, writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import path from "node:path";

import {afterEach, beforeEach, describe, expect, test} from "vitest";
import {z} from "zod";

import {fetchLoopbackContent} from "../support/fetch-loopback-content.js";
import {insertMemberSession} from "../support/member-session.js";
import {
  pageFontHosts,
  pageScriptHosts,
  pageStyleHosts,
} from "../../src/core/page-resource-hosts.js";
import {
  type BrowserActor,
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

const pageScript = "/* the page script of the web build */";
const declaration = {
  data: {collections: {votes: {read: "member", write: "author"}}},
  version: 1,
};
const runtimeSchema = z.object({
  declarationHash: z.string().nullable(),
  viewer: z.object({manager: z.boolean(), visitorId: z.string().nullable()}).strict(),
}).loose();
const leaseSchema = z.object({baseUrl: z.url()}).loose();

/** The public hosts that each directive permits. No other directive has one. */
const publicHosts = new Map<string, readonly string[]>([
  ["font-src", pageFontHosts],
  ["script-src", pageScriptHosts],
  ["style-src", pageStyleHosts],
]);

/** Each directive of a policy with its sources. */
function directivesOf(response: Response): Map<string, readonly string[]> {
  const policy = response.headers.get("Content-Security-Policy") ?? "";
  return new Map(policy.split("; ").filter((entry) => entry !== "").map((entry) => {
    const [name = "", ...sources] = entry.split(" ");
    return [name, sources];
  }));
}

describe("the bridge between a page and its documents", () => {
  let installation: TestInstallation;
  let server: RunningTestServer;
  let webAssetsRoot: string;
  let client: RestrictedAccessClient;
  let owner: KeyActor;
  let member: KeyActor;
  let artifact: TestArtifact;
  let versionUrl: string;

  beforeEach(async () => {
    installation = await createTestInstallation();
    webAssetsRoot = await mkdtemp(path.join(tmpdir(), "artifact-server-bridge-"));
    await Promise.all([
      writeFile(path.join(webAssetsRoot, "page-runtime.js"), pageScript),
      writeFile(path.join(webAssetsRoot, "review-frame.html"), "<!doctype html>"),
    ]);
    server = await startTestServer(installation, {webAssetsRoot});
    client = await RestrictedAccessClient.start(server, installation);
    owner = await client.member("Ada", "ada@example.test");
    member = await client.member("Ben", "ben@example.test");
    ({artifact, versionUrl} =
      await client.publish(owner, installation, "Poll", "account_required"));
  });

  afterEach(async () => {
    await server.stop();
    await removeTestInstallation(installation);
    await rm(webAssetsRoot, {force: true, recursive: true});
  });

  const declare = async (next: RequestBody | null): Promise<void> => {
    const response = await client.api(
      owner,
      "PUT",
      `/api/v1/artifacts/${artifact.id}/runtime`,
      {declaration: next, expectedCurrentVersionId: artifact.currentVersionId},
    );
    expect(response.status).toBe(200);
  };

  const browser = ({memberId}: KeyActor): BrowserActor => {
    if (memberId === null) throw new Error("A service key has no person.");
    return {cookies: insertMemberSession(installation, memberId), id: memberId};
  };

  const readRuntime = async (actor: BrowserActor | KeyActor) => runtimeSchema.parse(
    await (await client.api(actor, "GET", `/api/v1/artifacts/${artifact.id}/runtime`)).json(),
  );

  const openLease = async (): Promise<string> => {
    const response = await client.api(
      browser(member),
      "POST",
      `/api/v1/artifacts/${artifact.id}/versions/${artifact.currentVersionId}/preview-leases`,
    );
    expect(response.status).toBe(201);
    return leaseSchema.parse(await response.json()).baseUrl;
  };

  test("RTM-006: every content host delivers the same page script without a session", async () => {
    const hosts = [versionUrl, await openLease()];
    const responses = await Promise.all(hosts.map((host) =>
      fetchLoopbackContent(new URL("/.artifactserver/runtime.js", host))
    ));
    expect(await Promise.all(responses.map((response) => response.text())))
      .toEqual([pageScript, pageScript]);
    for (const response of responses) {
      expect(response.status).toBe(200);
      expect(Object.fromEntries(response.headers)).toMatchObject({
        "access-control-allow-origin": "*",
        "cache-control": "no-cache, must-revalidate",
        "content-type": "text/javascript; charset=utf-8",
        "cross-origin-resource-policy": "cross-origin",
        "x-content-type-options": "nosniff",
      });
      expect(response.headers.has("set-cookie")).toBe(false);
    }
    // No other path below the reserved segment exists, and the application host
    // does not deliver the script.
    const other = await fetchLoopbackContent(
      new URL("/.artifactserver/page-runtime.js", await openLease()),
    );
    expect(other.status).toBe(404);
    expect((await fetch(new URL("/.artifactserver/runtime.js", server.baseUrl))).status)
      .toBe(404);
  });

  test("RTM-006: a preview lease of an artifact with a declaration allows no other host", async () => {
    const lease = await openLease();
    const host = new URL(lease).hostname;
    const before = await fetchLoopbackContent(lease);
    expect(before.status).toBe(200);
    expect(before.headers.has("content-security-policy")).toBe(false);

    // The declaration applies to a lease that is already open.
    await declare(declaration);
    const directives = directivesOf(await fetchLoopbackContent(lease));
    const network = [`http://${host}:*`, `https://${host}`];
    const media = [...network, "data:", "blob:"];
    expect(Object.fromEntries(directives)).toEqual({
      "connect-src": network,
      "default-src": ["'none'"],
      "font-src": [...media, ...pageFontHosts],
      "frame-src": network,
      "img-src": media,
      "media-src": media,
      "script-src": ["'unsafe-inline'", ...network, ...pageScriptHosts],
      "style-src": ["'unsafe-inline'", ...network, ...pageStyleHosts],
    });
    await declare(null);
    expect((await fetchLoopbackContent(lease)).headers.has("content-security-policy"))
      .toBe(false);
  });

  test("RTM-006: the review frame limits a page with data to its own lease and the public hosts", async () => {
    const token = new URL(await openLease()).hostname.split(".", 1)[0] ?? "";
    const frame = (query: string) => fetch(new URL(`/review-frame${query}`, server.baseUrl));
    const plain = directivesOf(await frame(""));
    expect(plain.get("img-src")).toContain("*");

    const limited = directivesOf(await frame(`?dataLease=${token}`));
    expect(limited.get("frame-ancestors")).toEqual(["'self'"]);
    for (const [name, sources] of limited) {
      const hosts = sources.filter((source) => source.includes("//"))
        .filter((source) => source !== `${server.baseUrl}/favicon.svg`)
        .filter((source) => !publicHosts.get(name)?.includes(source));
      expect({hosts: hosts.filter((source) => !source.includes(`//${token}.`)), name})
        .toEqual({hosts: [], name});
      expect(sources).not.toContain("*");
    }
    const invalid = await Promise.all([
      "?dataLease=",
      "?dataLease=*",
      `?dataLease=${encodeURIComponent(`${token}; img-src *`)}`,
    ].map(frame));
    expect(invalid.map(({status}) => status)).toEqual([422, 422, 422]);
  });

  test("RTM-006: the runtime state gives a person only their own visitor ID and role", async () => {
    await declare(declaration);
    const ben = browser(member);
    expect((await readRuntime(ben)).viewer).toEqual({manager: false, visitorId: null});
    const {declarationHash} = await readRuntime(ben);
    const consent = `/api/v1/artifacts/${artifact.id}/runtime/consent`;
    expect((await client.api(ben, "PUT", consent, {declarationHash, granted: false})).status)
      .toBe(200);
    const {viewer} = await readRuntime(ben);
    expect(viewer).toEqual({
      manager: false,
      visitorId: expect.stringMatching(/^vis_/u),
    });
    expect((await readRuntime(browser(member))).viewer).toEqual(viewer);

    const ada = browser(owner);
    await client.api(ada, "PUT", consent, {declarationHash, granted: true});
    const managed = (await readRuntime(ada)).viewer;
    expect(managed.manager).toBe(true);
    expect(managed.visitorId).not.toBe(viewer.visitorId);
    expect((await readRuntime(member)).viewer).toEqual({manager: false, visitorId: null});
  });
});
