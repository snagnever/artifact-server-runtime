import {afterEach, beforeEach, describe, expect, test} from "vitest";
import {z} from "zod";

import {insertMemberSession} from "../support/member-session.js";
import {
  type Actor,
  type BrowserActor,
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

const publicationSchema = z.object({number: z.number(), versionId: z.string()}).strict();
const versionListSchema = z.object({
  versions: z.array(z.object({
    number: z.number(),
    publishedByPage: z.boolean(),
    publisherPrincipalId: z.string(),
  }).loose()),
}).loose();
const idempotencyKey = "page-publication-key";
const files = [{path: "data.json", text: "[1]"}];

const refusal = async (response: Response) =>
  [response.status, errorSchema.parse(await response.json()).error.code];

describe("publication by a page over HTTP", () => {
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
    ada = await client.member("Ada", "ada@example.test");
    ben = await client.member("Ben", "ben@example.test");
    ({artifact} = await client.publish(ada, installation, "List", "account_required"));
  });

  afterEach(async () => {
    await server.stop();
    await removeTestInstallation(installation);
  });

  const route = (suffix: string) => `/api/v1/artifacts/${artifact.id}${suffix}`;
  const publish = (actor: Actor, change: RequestBody = {}) =>
    client.api(actor, "POST", route("/page-publications"), {
      expectedCurrentVersionId: artifact.currentVersionId,
      files,
      ...change,
    }, {idempotencyKey});
  const versions = async () =>
    versionListSchema.parse((await client.mcp(ada, "artifact_version_list", {
      artifactId: artifact.id,
    })).structured).versions;

  const declare = async () => {
    const response = await client.api(ada, "PUT", route("/runtime"), {
      declaration: {capabilities: {publish: {}}, version: 2},
      expectedCurrentVersionId: artifact.currentVersionId,
    });
    expect(response.status).toBe(200);
  };
  const browser = ({memberId}: KeyActor): BrowserActor => {
    if (memberId === null) throw new Error("A service key has no person.");
    return {cookies: insertMemberSession(installation, memberId), id: memberId};
  };
  const accept = async (actor: BrowserActor) => {
    const state = z.object({declarationHash: z.string()}).loose()
      .parse(await (await client.api(actor, "GET", route("/runtime"))).json());
    const response = await client.api(actor, "PUT", route("/runtime/consent"), {
      declarationHash: state.declarationHash,
      granted: true,
    });
    expect(response.status).toBe(200);
  };

  test("RTM-019: a publication by a page needs the declared capability, a browser session, and the consent of the person", async () => {
    const page = browser(ben);
    expect(await refusal(await publish(page))).toEqual([404, "RUNTIME_NOT_DECLARED"]);
    await declare();
    expect(await refusal(await publish(page))).toEqual([403, "CONSENT_REQUIRED"]);
    // An API key can publish, but it must not state that a page did.
    expect(await refusal(await publish(ada))).toEqual([403, "AUTHORIZATION_DENIED"]);
    await accept(page);
    expect(await refusal(await publish(page, {accessSetting: "public_link"})))
      .toEqual([422, "INVALID_INPUT"]);
    expect(await versions()).toHaveLength(1);

    const response = await publish(page);
    expect(response.status).toBe(201);
    const published = publicationSchema.parse(await response.json());
    expect(published.number).toBe(2);
    expect((await versions()).find(({number}) => number === 2))
      .toMatchObject({publishedByPage: true, publisherPrincipalId: ben.memberId});

    // An exact retry gets the first result, and another change is refused.
    const replayed = await publish(page);
    expect([replayed.status, publicationSchema.parse(await replayed.json())])
      .toEqual([200, published]);
    expect(await refusal(await publish(page, {files: [{path: "data.json", text: "[2]"}]})))
      .toEqual([409, "IDEMPOTENCY_CONFLICT"]);
    expect(await versions()).toHaveLength(2);
  });
});
