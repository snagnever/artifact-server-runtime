import {afterEach, beforeEach, describe, expect, test} from "vitest";
import {z} from "zod";

import {insertMemberSession} from "../support/member-session.js";
import {
  type Actor,
  type BrowserActor,
  type KeyActor,
  observe,
  type RequestBody,
  RestrictedAccessClient,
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
  declaration: z.unknown(),
  declarationHash: z.string(),
  projectFiles: z.unknown(),
}).loose();

describe("files of other artifacts over HTTP and MCP", () => {
  let installation: TestInstallation;
  let server: RunningTestServer;
  let client: RestrictedAccessClient;
  let ada: KeyActor;
  let ben: BrowserActor;
  let artifact: TestArtifact;
  let visible: TestArtifact;
  let hidden: TestArtifact;

  beforeEach(async () => {
    installation = await createTestInstallation();
    server = await startTestServer(installation);
    client = await RestrictedAccessClient.start(server, installation);
    ada = await client.member("Ada", "ada@example.test");
    const {memberId} = await client.member("Ben", "ben@example.test");
    if (memberId === null) throw new Error("The member has no ID.");
    ben = {cookies: insertMemberSession(installation, memberId), id: memberId};
    ({artifact} = await client.publish(ada, installation, "Reader", "account_required"));
    ({artifact: visible} = await client.publish(ada, installation, "Visible", "account_required"));
    ({artifact: hidden} = await client.publish(ada, installation, "Hidden", "restricted"));
  });

  afterEach(async () => {
    await server.stop();
    await removeTestInstallation(installation);
  });

  const route = (suffix: string) => `/api/v1/artifacts/${artifact.id}${suffix}`;
  const declare = (projectFiles: RequestBody) =>
    client.api(ada, "PUT", route("/runtime"), {
      declaration: {capabilities: {projectFiles}, version: 2},
      expectedCurrentVersionId: artifact.currentVersionId,
    });
  const state = async (actor: Actor) =>
    stateSchema.parse(await (await client.api(actor, "GET", route("/runtime"))).json());
  const observed = async (actor: Actor, suffix: string) =>
    observe(await client.api(actor, "GET", route(`/project-files/${suffix}`)));

  test("RTM-021: each person reads the declared artifacts with their own access, after the consent", async () => {
    const declared = [visible.id, unknownArtifactId, hidden.id];
    expect((await declare({artifacts: [...declared, visible.id]})).status).toBe(200);

    const seenByBen = await state(ben);
    expect(seenByBen).toMatchObject({
      declaration: {capabilities: {projectFiles: {artifacts: declared.toSorted()}}},
      projectFiles: {artifacts: [{artifactId: visible.id, name: "Visible"}], otherCount: 2},
    });
    const seenByAda = await client.mcp(ada, "artifact_get", {artifactId: artifact.id});
    expect(seenByAda.structured).toMatchObject({runtime: {projectFiles: {otherCount: 1}}});
    expect(JSON.stringify(seenByAda.structured)).toContain('"name":"Hidden"');

    expect(await observed(ben, visible.id)).toMatchObject({status: 403});
    const answered = await client.api(ben, "PUT", route("/runtime/consent"), {
      declarationHash: seenByBen.declarationHash,
      granted: true,
    });
    expect(answered.status).toBe(200);
    expect(await observed(ben, visible.id)).toMatchObject({status: 200});

    // The answer for a hidden artifact shows nothing that an unknown one does not.
    const suffixes = ["", "/content?path=index.html", "/content?path=missing.txt"];
    const answers = (artifactId: string) =>
      Promise.all(suffixes.map((suffix) => observed(ben, `${artifactId}${suffix}`)));
    const refused = await answers(hidden.id);
    expect(refused.map(({status}) => status)).toEqual([404, 404, 404]);
    expect(refused).toEqual(await answers(unknownArtifactId));

    expect(await observed(ben, `${visible.id}/content?path=index.html&offset=100000`))
      .toMatchObject({status: 422});
    expect(await observed(ben, artifact.id)).toMatchObject({status: 404});
  });

  test("RTM-021: a declaration names 1 to 20 valid artifact IDs", async () => {
    const many = Array.from({length: 21}, (_, index) => `art_${index}`);
    const statuses = await Promise.all(
      [[], many, ["../art"], [""]].map(async (artifacts) => (await declare({artifacts})).status),
    );
    expect(statuses).toEqual([400, 400, 400, 400]);
    expect((await declare({artifacts: many.slice(1)})).status).toBe(200);
  });
});
