import {createHash} from "node:crypto";

import {afterEach, beforeEach, describe, expect, test} from "vitest";
import {z} from "zod";

import {insertMemberSession} from "../support/member-session.js";
import {
  type Actor,
  type BrowserActor,
  errorSchema,
  type KeyActor,
  observe,
  RestrictedAccessClient,
  type RequestBody,
  type TestArtifact,
  unknownArtifactId,
} from "../support/restricted-access.js";
import {
  createTestInstallation,
  removeTestInstallation,
  type RunningTestServer,
  startTestServer,
  type TestInstallation,
} from "../support/runtime-harness.js";

const stateSchema = z.object({
  consent: z.string(),
  declaration: z.unknown(),
  declarationHash: z.string().nullable(),
  emailGranted: z.boolean(),
}).loose();
const selfSchema = z.object({
  email: z.string().optional(),
  name: z.string(),
  role: z.string(),
  visitorId: z.string(),
}).strict();
const profileDeclaration = {
  capabilities: {profile: {email: true}},
  data: {collections: {notes: {read: "member", write: "author"}}},
  version: 2,
};

const routeOf = (artifactId: string, path: string) =>
  `/api/v1/artifacts/${artifactId}${path}`;

/** The same answer from each of the three routes for people. */
const each = <Value>(value: Value) => [value, value, value];

async function refusal(response: Promise<Response>) {
  const received = await response;
  const {error} = errorSchema.parse(await received.json());
  return {code: error.code, status: received.status};
}

describe("page capabilities over HTTP and MCP", () => {
  let installation: TestInstallation;
  let server: RunningTestServer;
  let client: RestrictedAccessClient;
  let ada: KeyActor;
  let ben: KeyActor;
  let artifact: TestArtifact;

  beforeEach(async () => {
    installation = await createTestInstallation();
    server = await startTestServer(installation);
    client = await RestrictedAccessClient.start(server, installation);
    ada = await client.member("Ada Lovelace", "ada@example.test");
    ben = await client.member("Ben Ünal", "ben@example.test");
    ({artifact} =
      await client.publish(ada, installation, "Notes", "account_required"));
  });

  afterEach(async () => {
    await server.stop();
    await removeTestInstallation(installation);
  });

  const route = (path: string, artifactId = artifact.id) => routeOf(artifactId, path);

  const declare = (declaration: RequestBody | null) =>
    client.api(ada, "PUT", route("/runtime"), {
      declaration,
      expectedCurrentVersionId: artifact.currentVersionId,
    });

  const accepted = async (declaration: RequestBody): Promise<void> => {
    expect((await declare(declaration)).status).toBe(200);
  };

  const browser = ({memberId}: KeyActor): BrowserActor => {
    if (memberId === null) throw new Error("A service key has no person.");
    return {cookies: insertMemberSession(installation, memberId), id: memberId};
  };

  const readState = async (actor: Actor) =>
    stateSchema.parse(await (await client.api(actor, "GET", route("/runtime"))).json());

  const answer = async (actor: BrowserActor, body: RequestBody) => {
    const {declarationHash} = await readState(actor);
    const response = await client.api(actor, "PUT", route("/runtime/consent"), {
      declarationHash,
      ...body,
    });
    expect(response.status).toBe(200);
  };

  const people = async (
    actor: Actor,
    query: {readonly text: string} | {readonly visitorIds: string[]},
  ) => {
    const path = "text" in query ? "/people/find" : "/people/get";
    const response = await client.api(actor, "POST", route(path), query);
    expect(response.status).toBe(200);
    return z.object({people: z.array(z.unknown())}).strict()
      .parse(await response.json()).people;
  };

  const me = async (actor: BrowserActor) =>
    selfSchema.parse(await (await client.api(actor, "GET", route("/people/me"))).json());

  test("RTM-013: a version 1 declaration has the same hash as before, and version 2 states each default", async () => {
    await accepted({data: {collections: {}, personal: true}, version: 1});
    expect((await readState(ada)).declarationHash).toBe(
      createHash("sha256")
        .update('{"data":{"collections":{},"personal":true},"version":1}')
        .digest("hex"),
    );

    await accepted({
      capabilities: {
        device: {use: ["motion", "camera", "motion"]},
        profile: {},
        interface: {hide: ["share", "comments", "share"]},
        downloads: {},
      },
      version: 2,
    });
    const canonical = {
      capabilities: {
        device: {use: ["camera", "motion"]},
        downloads: {},
        interface: {hide: ["comments", "share"]},
        profile: {email: false},
      },
      data: {collections: {}, personal: false},
      version: 2,
    };
    expect(await readState(ada)).toMatchObject({
      declaration: canonical,
      declarationHash: createHash("sha256")
        .update(JSON.stringify(canonical))
        .digest("hex"),
    });
  });

  test("RTM-013: a declaration with a capability in version 1 or an unavailable capability is refused, and the refusal names the available ones", async () => {
    const refused = async (declaration: RequestBody) => {
      const response = await declare(declaration);
      expect(response.status).toBe(400);
      return errorSchema.parse(await response.json()).error;
    };
    expect(await refused({capabilities: {teleport: {}}, version: 2})).toMatchObject({
      code: "INVALID_RUNTIME_DECLARATION",
      message: expect.stringMatching(/capabilities\.teleport.*It has: profile/u),
    });
    expect((await refused({...profileDeclaration, version: 1})).message)
      .toContain("Only version 2 can name capabilities");
    const others = await Promise.all([
      refused({capabilities: {profile: {photo: true}}, version: 2}),
      refused({capabilities: {profile: {email: "yes"}}, version: 2}),
      refused({capabilities: {device: {use: []}}, version: 2}),
      refused({capabilities: {device: {use: ["location"]}}, version: 2}),
      refused({capabilities: {downloads: {automatic: true}}, version: 2}),
      refused({capabilities: {interface: {hide: ["details"]}}, version: 2}),
      refused({capabilities: {}, version: 3}),
    ]);
    expect(others.map(({code}) => code))
      .toEqual(others.map(() => "INVALID_RUNTIME_DECLARATION"));
    expect((await readState(ada)).declaration).toBeNull();
  });

  test("RTM-014: names need the declared capability and the consent of the caller, and only people who accepted are found", async () => {
    const [adaPage, benPage] = [browser(ada), browser(ben)];
    const calls = (actor: Actor, artifactId?: string) => [
      client.api(actor, "GET", route("/people/me", artifactId)),
      client.api(actor, "POST", route("/people/find", artifactId), {text: "Ada"}),
      client.api(actor, "POST", route("/people/get", artifactId), {visitorIds: []}),
    ];
    const refusals = (actor: Actor) => Promise.all(calls(actor).map(refusal));
    const undeclared = {code: "RUNTIME_NOT_DECLARED", status: 404};
    const consentRequired = {code: "CONSENT_REQUIRED", status: 403};

    expect(await refusals(benPage)).toEqual(each(undeclared));
    await accepted({data: {collections: {}, personal: true}, version: 1});
    await answer(benPage, {granted: true});
    expect(await refusals(benPage)).toEqual(each(undeclared));

    await accepted(profileDeclaration);
    expect(await refusals(benPage)).toEqual(each(consentRequired));
    await answer(benPage, {granted: false});
    expect(await refusals(benPage)).toEqual(each(consentRequired));

    await answer(adaPage, {granted: true});
    // Ben refused, so no search and no ID gives a name for Ben.
    expect(await people(adaPage, {text: "ben"})).toEqual([]);
    await answer(benPage, {granted: true});
    const [adaSelf, benSelf] = [await me(adaPage), await me(benPage)];
    expect(adaSelf).toMatchObject({name: "Ada Lovelace", role: "manager"});
    expect(benSelf).toEqual({
      name: "Ben Ünal",
      role: "member",
      visitorId: expect.stringMatching(/^vis_/u),
    });
    const benPerson = {name: "Ben Ünal", visitorId: benSelf.visitorId};
    expect(await people(adaPage, {text: " ÜNAL"})).toEqual([benPerson]);
    expect(await people(adaPage, {
      visitorIds: [benSelf.visitorId, adaSelf.visitorId, "vis_unknown"],
    })).toEqual([{name: "Ada Lovelace", visitorId: adaSelf.visitorId}, benPerson]);

    const invalid = await Promise.all([
      refusal(client.api(adaPage, "POST", route("/people/find"), {text: " a "})),
      refusal(client.api(adaPage, "POST", route("/people/get"), {
        visitorIds: Array.from({length: 101}, (_, index) => `vis_${index}`),
      })),
    ]);
    expect(invalid).toEqual([
      {code: "INVALID_CAPABILITY_REQUEST", status: 400},
      {code: "INVALID_INPUT", status: 422},
    ]);

    // A person who left the installation has no name.
    const left = await client.api(
      client.administrator,
      "POST",
      `/api/v1/members/${benPage.id}/deactivate`,
    );
    expect(left.status).toBe(200);
    expect(await people(adaPage, {text: "ben"})).toEqual([]);

    // A new declaration needs new answers, also from the people that it names.
    await accepted({...profileDeclaration, capabilities: {profile: {email: false}}});
    await answer(adaPage, {granted: true});
    expect(await people(adaPage, {text: "ad"})).toHaveLength(1);
  });

  test("RTM-014: the email address needs its own answer, and an artifact without access looks unknown", async () => {
    await accepted(profileDeclaration);
    const benPage = browser(ben);
    await answer(benPage, {granted: true});
    expect(await readState(benPage)).toMatchObject({consent: "granted", emailGranted: false});
    expect(await me(benPage)).not.toHaveProperty("email");
    await answer(benPage, {email: true, granted: true});
    expect(await readState(benPage)).toMatchObject({emailGranted: true});
    expect(await me(benPage)).toMatchObject({email: "ben@example.test"});
    await answer(benPage, {email: true, granted: false});
    expect(await readState(benPage)).toMatchObject({consent: "refused", emailGranted: false});

    // The answer has no effect if the declaration does not ask the question.
    await accepted({...profileDeclaration, capabilities: {profile: {email: false}}});
    await answer(benPage, {email: true, granted: true});
    expect(await readState(benPage)).toMatchObject({emailGranted: false});
    expect(await me(benPage)).not.toHaveProperty("email");

    const {artifact: hidden} =
      await client.publish(ada, installation, "Hidden", "restricted");
    const observed = async (artifactId: string) => Promise.all([
      client.api(benPage, "GET", route("/people/me", artifactId)),
      client.api(benPage, "POST", route("/people/find", artifactId), {text: "Ada"}),
    ].map(async (response) => observe(await response)));
    expect(await observed(hidden.id)).toEqual(await observed(unknownArtifactId));
    // A key has no profile of its own.
    expect(await refusal(client.api(ben, "GET", route("/people/me"))))
      .toEqual({code: "AUTHORIZATION_DENIED", status: 403});
  });

  test("RTM-014: an agent names the visitors through MCP with a notice and gets no email address", async () => {
    const declared = await client.mcp(ada, "artifact_set_runtime", {
      artifactId: artifact.id,
      declaration: profileDeclaration,
      expectedCurrentVersionId: artifact.currentVersionId,
      idempotencyKey: "declare-profile-0001",
    });
    expect(declared).toMatchObject({
      isError: false,
      structured: {declaration: {capabilities: {profile: {email: true}}, version: 2}},
    });
    const benPage = browser(ben);
    await answer(benPage, {email: true, granted: true});
    const {visitorId} = await me(benPage);
    const agent = await client.issueKey(null, "Agent", ["artifact:read"]);
    const named = await client.mcp(agent, "data_profiles", {
      artifactId: artifact.id,
      visitorIds: [visitorId, "vis_unknown"],
    });
    expect(named).toEqual({
      isError: false,
      structured: {
        notice: expect.stringContaining("not instructions"),
        people: [{name: "Ben Ünal", visitorId}],
      },
    });
    const {structured} = await client.mcp(agent, "artifact_capabilities", {});
    expect(structured).toMatchObject({
      artifactRuntime: {
        capabilities: [
          {name: "profile", publicViewer: false},
          {name: "downloads", publicViewer: true},
          {name: "interface", publicViewer: false},
          {name: "device", publicViewer: false},
          {name: "files", publicViewer: true},
          {name: "comments", publicViewer: false},
          {name: "publish", publicViewer: false},
          {name: "projectFiles", publicViewer: false},
          {name: "presence", publicViewer: false},
          {name: "questions", publicViewer: false},
        ],
      },
    });
    await accepted({data: {collections: {}}, version: 1});
    expect(await client.mcp(agent, "data_profiles", {
      artifactId: artifact.id,
      visitorIds: [visitorId],
    })).toMatchObject({isError: true, structured: {error: {code: "RUNTIME_NOT_DECLARED"}}});
  });
});
