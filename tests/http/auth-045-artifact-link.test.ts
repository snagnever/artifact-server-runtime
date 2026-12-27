import {randomUUID} from "node:crypto";
import {afterEach, beforeEach, describe, expect, test} from "vitest";
import {z} from "zod";

import {insertMemberSession} from "../support/member-session.js";
import {type PublishResponse, publishNew} from "../support/publishing.js";
import {type KeyActor, RestrictedAccessClient} from "../support/restricted-access.js";
import {
  createTestInstallation,
  removeTestInstallation,
  type RunningTestServer,
  startTestServer,
  type TestInstallation,
} from "../support/runtime-harness.js";

const browserAccept = "text/html,application/xhtml+xml,*/*;q=0.8";

const review = (published: PublishResponse, options: Readonly<Record<string, string>> = {}) => ({
  ...options,
  artifact: published.artifact.id,
  project: published.artifact.projectId,
  view: "focus",
});

describe("AUTH-045 one address for each artifact", () => {
  let installation: TestInstallation;
  let server: RunningTestServer;
  let ada: KeyActor;
  let ben: KeyActor;

  beforeEach(async () => {
    installation = await createTestInstallation();
    server = await startTestServer(installation);
    const client = await RestrictedAccessClient.start(server, installation);
    [ada, ben] = [
      await client.member("Ada", "ada@example.test"),
      await client.member("Ben", "ben@example.test"),
    ];
  });

  afterEach(async () => {
    await server.stop();
    await removeTestInstallation(installation);
  });

  const publish = async (
    accessSetting: "account_required" | "public_link" | "restricted",
  ): Promise<PublishResponse> =>
    (await publishNew(server, {...installation, apiToken: ada.token}, {
      accessSetting,
      content: `<h1>${accessSetting}</h1>`,
      idempotencyKey: `auth045-${accessSetting}`,
    })).body;

  const open = async (
    address: string,
    {accept = browserAccept, as = null}: {
      readonly accept?: string;
      readonly as?: KeyActor | null;
    } = {},
  ) => {
    const headers = new Headers({Accept: accept});
    if (as !== null) {
      headers.set("Cookie", insertMemberSession(installation, z.string().parse(as.memberId)).header);
    }
    const response = await fetch(new URL(address, server.baseUrl), {headers, redirect: "manual"});
    await response.arrayBuffer();
    const location = response.headers.get("location");
    return {
      cache: response.headers.get("cache-control"),
      location: location === null ? null : new URL(location),
      status: response.status,
    };
  };

  test("AUTH-045-B: one address opens Review for a member and the page or the sign-in for each other person", async () => {
    const [pub, shared] = [await publish("public_link"), await publish("account_required")];
    expect(pub.links.review).toBe(pub.links.artifact);

    const openedByMember = await Promise.all([pub, shared].map(async (published) => ({
      opened: await open(published.links.artifact, {as: ben}), published,
    })));
    for (const {opened, published} of openedByMember) {
      expect(opened).toMatchObject({cache: "no-store", status: 302});
      expect(opened.location?.pathname).toBe("/review");
      expect(Object.fromEntries(opened.location?.searchParams ?? [])).toEqual(review(published));
    }

    const visitor = await open(pub.links.artifact);
    expect(visitor).toMatchObject({cache: "no-store", status: 302});
    expect(visitor.location?.href).toBe(pub.links.version);

    const signIn = await open(shared.links.artifact);
    expect(signIn).toMatchObject({cache: "no-store", status: 302});
    expect(signIn.location?.pathname).toBe("/review");
    expect(Object.fromEntries(signIn.location?.searchParams ?? []))
      .toEqual({artifact: shared.artifact.id, view: "focus"});

    const options = "?mode=annotate&path=notes%2Ffirst%20page.html";
    const selected = {mode: "annotate", path: "notes/first page.html"};
    const [member, person, anonymous] = [
      await open(`${shared.links.artifact}${options}`, {as: ben}),
      await open(`${shared.links.artifact}${options}`),
      await open(`${pub.links.artifact}${options}`),
    ];
    expect(Object.fromEntries(member.location?.searchParams ?? [])).toEqual(review(shared, selected));
    expect(Object.fromEntries(person.location?.searchParams ?? []))
      .toEqual({...selected, artifact: shared.artifact.id, view: "focus"});
    expect(anonymous.location?.href)
      .toBe(new URL("/notes/first%20page.html", pub.links.version).href);
  });

  test("AUTH-045-F: the address does not say whether an artifact exists, and ignores an invalid option", async () => {
    const [mine, shared] = [await publish("restricted"), await publish("account_required")];
    const unknown = `art_${randomUUID()}`;
    const answers = [
      await open(`/artifacts/${mine.artifact.id}`),
      await open(`/artifacts/${unknown}`),
      await open(`/artifacts/${mine.artifact.id}`, {as: ben}),
      await open(`/artifacts/${unknown}`, {as: ben}),
    ];
    expect(answers.map(({cache, location, status}) => ({
      cache,
      search: location?.search.replace(mine.artifact.id, "ID").replace(unknown, "ID"),
      status,
    }))).toEqual(answers.map(() => ({cache: "no-store", search: "?artifact=ID&view=focus", status: 302})));

    // A program gets an error and no page to sign in.
    const program = await open(shared.links.artifact, {accept: "application/json"});
    expect(program).toMatchObject({location: null, status: 401});

    const invalid = await open(`${shared.links.artifact}?mode=edit&path=&version=ver_other`, {as: ben});
    expect(Object.fromEntries(invalid.location?.searchParams ?? [])).toEqual(review(shared));
  });
});
