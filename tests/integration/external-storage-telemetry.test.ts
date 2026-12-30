import {randomUUID} from "node:crypto";
import {createServer} from "node:http";
import {json} from "node:stream/consumers";

import {CreateBucketCommand, S3Client} from "@aws-sdk/client-s3";
import {Layer, ManagedRuntime, Redacted} from "effect";
import {afterEach, expect, test, vi} from "vitest";
import {z} from "zod";

import {browserLoginKinds, privateTeamBrowserAccess} from
  "../../src/core/browser-access.js";
import {
  createExternalStorageRuntime,
  type ExternalStorageRuntime,
} from "../../src/external-storage/create-external-storage-runtime.js";
import {otlpLayer, silentLoggingLayer} from
  "../../src/observability/application-observability.js";
import {createS3ObjectStorageProviderFactory} from
  "../../src/storage/s3-object-storage.js";
import {createPostgresDocumentStorage} from
  "../support/postgres-document-storage.js";
import {serverDatabaseUrl} from "../support/postgres-service-role.js";

const environment = z.object({
  ARTIFACT_SERVER_TEST_DATABASE_URL: z.string(),
  ARTIFACT_SERVER_TEST_S3_ACCESS_KEY: z.string(),
  ARTIFACT_SERVER_TEST_S3_ENDPOINT: z.string(),
  ARTIFACT_SERVER_TEST_S3_SECRET_KEY: z.string(),
}).parse(process.env);
const attributeSchema = z.object({
  key: z.string(),
  value: z.object({stringValue: z.string().optional()}).loose(),
}).loose();
const resourceSchema = z.object({
  resource: z.object({attributes: z.array(attributeSchema)}).loose(),
}).loose();
const signalSchema = z.object({
  resourceLogs: z.array(resourceSchema).default([]),
  resourceMetrics: z.array(resourceSchema).default([]),
  resourceSpans: z.array(resourceSchema).default([]),
});

const closers: (() => Promise<void>)[] = [];

afterEach(async () => {
  vi.unstubAllEnvs();
  for (const close of closers.splice(0).toReversed()) {
    // The runtimes close before the telemetry and the database that they use.
    // eslint-disable-next-line no-await-in-loop
    await close();
  }
});

/** Receive the telemetry of this process, and remember who sent each signal. */
async function startCollector() {
  const senders = new Map<string, Set<string>>();
  const collector = createServer((request, response) => {
    void json(request).then((body) => {
      const {resourceLogs, resourceMetrics, resourceSpans} = signalSchema.parse(body);
      const signal = request.url ?? "";
      const known = senders.get(signal) ?? new Set<string>();
      senders.set(signal, known);
      for (const {resource} of [...resourceLogs, ...resourceMetrics, ...resourceSpans]) {
        const sender = resource.attributes.find(({key}) => key === "service.instance.id");
        known.add(sender?.value.stringValue ?? "unknown");
      }
      return response.writeHead(200).end();
    });
  });
  await new Promise<void>((resolve) => {
    collector.listen(0, "127.0.0.1", resolve);
  });
  closers.push(() => new Promise((resolve) => {
    collector.close(() => resolve());
    collector.closeAllConnections();
  }));
  const {port} = z.object({port: z.number()}).parse(collector.address());
  vi.stubEnv("OTEL_EXPORTER_OTLP_ENDPOINT", `http://127.0.0.1:${port}`);
  for (const signal of ["LOGS", "METRICS", "TRACES"]) {
    vi.stubEnv(`OTEL_${signal}_EXPORTER`, "otlp");
  }
  for (const interval of ["BLRP_SCHEDULE_DELAY", "BSP_SCHEDULE_DELAY", "METRIC_EXPORT_INTERVAL"]) {
    vi.stubEnv(`OTEL_${interval}`, "25");
  }
  return senders;
}

test("OPS-009: two runtimes of one process send their telemetry through one exporter", async () => {
  const senders = await startCollector();
  const storage = await createPostgresDocumentStorage(
    environment.ARTIFACT_SERVER_TEST_DATABASE_URL,
  );
  closers.push(() => storage.close());
  const bucket = `telemetry-${randomUUID()}`;
  const access = {
    endpoint: environment.ARTIFACT_SERVER_TEST_S3_ENDPOINT,
    forcePathStyle: true,
    region: "us-east-1",
  };
  const accessKeyId = environment.ARTIFACT_SERVER_TEST_S3_ACCESS_KEY;
  const secretAccessKey = environment.ARTIFACT_SERVER_TEST_S3_SECRET_KEY;
  const client = new S3Client({...access, credentials: {accessKeyId, secretAccessKey}});
  await client.send(new CreateBucketCommand({Bucket: bucket}));
  client.destroy();
  const databaseUrl = Redacted.make(await serverDatabaseUrl(storage.databaseUrl));

  const exporter = ManagedRuntime.make(otlpLayer({
    deploymentMode: "external-storage",
    installationId: "one-process",
    serviceVersion: "1.2.3",
  }).pipe(Layer.provideMerge(silentLoggingLayer)));
  closers.push(() => exporter.dispose());
  const telemetry = Layer.succeedContext(await exporter.context());
  const serve = (installationId: string, digit: string) => createExternalStorageRuntime({
    apiToken: Redacted.make(`as_key_key_${digit.repeat(32)}_${"c".repeat(43)}`),
    bootstrapAdministratorEmail: "administrator@example.test",
    browserAccess: privateTeamBrowserAccess(browserLoginKinds.oidc),
    completedRequestLogSampleRate: 1,
    contentDomain: "content.example.net",
    databaseUrl,
    installationId,
    objectStorage: createS3ObjectStorageProviderFactory({
      ...access,
      accessKeyId,
      bucket,
      secretAccessKey: Redacted.make(secretAccessKey),
    }),
    telemetry,
  });
  const [first, second] = await Promise.all([serve("first", "1"), serve("second", "2")]);
  // The test closes the first runtime.
  closers.push(() => second.close());

  await readHealth(first);
  await readHealth(second);
  await everySignal(senders);
  const seen = sendersOf(senders);
  // The end of one runtime does not end the telemetry of the other one.
  await first.close();
  senders.clear();
  await readHealth(second);
  await everySignal(senders);

  expect(seen).toHaveLength(1);
  expect(sendersOf(senders)).toEqual(seen);
});

async function readHealth({app}: ExternalStorageRuntime): Promise<void> {
  const answer = await app.fetch(new Request("https://artifacts.example.com/health"));
  expect(answer.status).toBe(200);
}

function everySignal(senders: ReadonlyMap<string, ReadonlySet<string>>): Promise<void> {
  return vi.waitFor(() => {
    expect([...senders.keys()].toSorted()).toEqual(["/v1/logs", "/v1/metrics", "/v1/traces"]);
  }, 10_000);
}

function sendersOf(senders: ReadonlyMap<string, ReadonlySet<string>>): readonly string[] {
  const all = new Set<string>();
  for (const ids of senders.values()) for (const id of ids) all.add(id);
  return [...all];
}
