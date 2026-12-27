import {afterEach, beforeEach, expect, test} from "vitest";
import {z} from "zod";

import {
  type Actor,
  errorSchema,
  type KeyActor,
  type RequestBody,
  RestrictedAccessClient,
} from "../support/restricted-access.js";
import {
  createTestInstallation,
  removeTestInstallation,
  type RunningTestServer,
  startTestServer,
  type TestInstallation,
} from "../support/runtime-harness.js";

const stateSchema = z.object({
  pageReport: z.object({errors: z.array(z.unknown()), openedAt: z.string()}).nullable(),
}).loose();
const savedSchema = z.object({saved: z.boolean()}).strict();

const error = {
  kind: "script",
  line: 3,
  message: "ReferenceError: total is not defined",
  path: "index.html",
  source: null,
};

let installation: TestInstallation;
let server: RunningTestServer;
let client: RestrictedAccessClient;

beforeEach(async () => {
  installation = await createTestInstallation();
  server = await startTestServer(installation);
  client = await RestrictedAccessClient.start(server, installation);
});

afterEach(async () => {
  await server.stop();
  await removeTestInstallation(installation);
});

test("RTM-031-F: a member who does not manage the artifact cannot write or read a report, and a report that is not valid changes nothing", async () => {
  const [ana, ben] = await Promise.all([
    client.member("Ana", "ana@example.com"),
    client.member("Ben", "ben@example.com"),
  ]);
  const {artifact} = await client.publish(ana, installation, "Costs", "account_required");
  const versionId = artifact.currentVersionId;
  const save = (actor: Actor | null, report: RequestBody) =>
    client.api(actor, "PUT", `/api/v1/artifacts/${artifact.id}/page-report`, report);
  const readReport = async (actor: KeyActor) => stateSchema.parse(
    (await client.mcp(actor, "artifact_get", {artifactId: artifact.id})).structured,
  ).pageReport;

  const refused = await save(ben, {errors: [error], versionId});
  expect(refused.status).toBe(403);
  expect(errorSchema.parse(await refused.json()).error.code).toBe("AUTHORIZATION_DENIED");
  expect((await save(null, {errors: [error], versionId})).status).toBe(401);
  const invalid = await Promise.all([
    {errors: Array.from({length: 21}, () => error), versionId},
    {errors: [{...error, message: "a".repeat(501)}], versionId},
    {errors: [{...error, kind: "other"}], versionId},
  ].map((report) => save(ana, report)));
  expect(invalid.map(({status}) => status)).toEqual([422, 422, 422]);
  const other = await save(ana, {errors: [error], versionId: "ver_other"});
  expect(savedSchema.parse(await other.json())).toEqual({saved: false});
  expect(await readReport(ana)).toBeNull();

  const accepted = await save(ana, {errors: [error], versionId});
  expect(savedSchema.parse(await accepted.json())).toEqual({saved: true});
  expect(await readReport(ana)).toMatchObject({errors: [error]});
  expect(await readReport(ben)).toBeNull();
});
