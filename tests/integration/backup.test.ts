import {execFile, spawn} from "node:child_process";
import {createHash, randomUUID} from "node:crypto";
import path from "node:path";
import {setTimeout} from "node:timers/promises";
import {promisify} from "node:util";

import {CreateBucketCommand, S3Client} from "@aws-sdk/client-s3";
import {Effect, Redacted} from "effect";
import {afterAll, afterEach, beforeEach, expect, test, vi} from "vitest";
import {z} from "zod";

import {browserLoginKinds, privateTeamBrowserAccess} from
  "../../src/core/browser-access.js";
import {defaultProjectId} from "../../src/core/model.js";
import {
  createExternalStorageRuntime,
  type ExternalStorageRuntime,
} from "../../src/external-storage/create-external-storage-runtime.js";
import {Backups} from "../../src/lifecycle/backup.js";
import {parseBackupConfiguration} from
  "../../src/lifecycle/runtime-configuration.js";
import type {
  ObjectStorageProvider,
  ObjectStorageProviderFactory,
} from "../../src/storage/object-storage-provider.js";
import {PostgresBackup} from "../../src/storage/postgres-backup.js";
import {PostgresDatabase} from "../../src/storage/postgres-database.js";
import {requiredPostgresSchemaVersion} from
  "../../src/storage/postgres-migrations.js";
import {createS3ObjectStorageProviderFactory} from
  "../../src/storage/s3-object-storage.js";
import type {DocumentStorage} from "../support/document-storage.js";
import {createPostgresDocumentStorage} from
  "../support/postgres-document-storage.js";

const run = promisify(execFile);
const repositoryRoot = path.resolve(import.meta.dirname, "../..");
const region = "us-east-1";
const installationId = "backup-installation";
const contentDomain = "content.example.net";
const origin = "https://artifacts.example.com";
const day = 86_400_000;
const retentionDays = 30;
const apiToken = `as_key_key_${"1".repeat(32)}_${"b".repeat(43)}`;

const uploadSchema = z.object({
  commitUrl: z.url(),
  files: z.array(z.object({uploadUrl: z.url()})),
}).loose();
const publicationSchema = z.object({
  artifact: z.object({currentVersionId: z.string(), id: z.string()}).loose(),
  links: z.object({version: z.url()}).loose(),
}).loose();
const tableNamesSchema = z.array(z.object({name: z.string()}));

type TestStorage = DocumentStorage & {readonly databaseUrl: string};

/** One installation with its own database and bucket. */
interface Place {
  readonly bucket: string;
  readonly database: PostgresDatabase;
  readonly objectStorage: ObjectStorageProviderFactory;
  readonly storage: TestStorage;
}

const environment = z.object({
  ARTIFACT_SERVER_TEST_DATABASE_URL: z.string(),
  ARTIFACT_SERVER_TEST_S3_ACCESS_KEY: z.string(),
  ARTIFACT_SERVER_TEST_S3_ENDPOINT: z.string(),
  ARTIFACT_SERVER_TEST_S3_SECRET_KEY: z.string(),
}).parse(process.env);
const client = new S3Client({
  credentials: {
    accessKeyId: environment.ARTIFACT_SERVER_TEST_S3_ACCESS_KEY,
    secretAccessKey: environment.ARTIFACT_SERVER_TEST_S3_SECRET_KEY,
  },
  endpoint: environment.ARTIFACT_SERVER_TEST_S3_ENDPOINT,
  forcePathStyle: true,
  region,
});

const closers: (() => Promise<void>)[] = [];
let backupBucket: string;
let backupStorage: ObjectStorageProviderFactory;
let source: Place;
let runtime: ExternalStorageRuntime;

afterAll(() => client.destroy());

beforeEach(async () => {
  backupBucket = await createBucket();
  backupStorage = storageIn(backupBucket);
  source = await createPlace();
  runtime = await serve(source);
});

afterEach(async () => {
  for (const close of closers.splice(0).toReversed()) {
    // The database closes after each connection to it.
    // eslint-disable-next-line no-await-in-loop
    await close();
  }
});

async function createBucket(): Promise<string> {
  const bucket = `backup-${randomUUID()}`;
  await client.send(new CreateBucketCommand({Bucket: bucket}));
  return bucket;
}

function storageIn(bucket: string): ObjectStorageProviderFactory {
  return createS3ObjectStorageProviderFactory({
    accessKeyId: environment.ARTIFACT_SERVER_TEST_S3_ACCESS_KEY,
    bucket,
    endpoint: environment.ARTIFACT_SERVER_TEST_S3_ENDPOINT,
    forcePathStyle: true,
    region,
    secretAccessKey: Redacted.make(environment.ARTIFACT_SERVER_TEST_S3_SECRET_KEY),
  });
}

async function createPlace(): Promise<Place> {
  const bucket = await createBucket();
  const storage = await createPostgresDocumentStorage(
    environment.ARTIFACT_SERVER_TEST_DATABASE_URL,
  );
  closers.push(() => storage.close());
  const database = await PostgresDatabase.open({
    maxConnections: 3,
    url: Redacted.make(storage.databaseUrl),
  }, "validate");
  closers.push(() => database.close());
  return {bucket, database, objectStorage: storageIn(bucket), storage};
}

async function serve(place: Place): Promise<ExternalStorageRuntime> {
  const served = await createExternalStorageRuntime({
    apiToken: Redacted.make(apiToken),
    applicationOrigin: origin,
    bootstrapAdministratorEmail: "administrator@example.test",
    browserAccess: privateTeamBrowserAccess(browserLoginKinds.oidc),
    contentDomain,
    databaseUrl: Redacted.make(place.storage.databaseUrl),
    installationId,
    objectStorage: place.objectStorage,
  });
  closers.push(() => served.close());
  return served;
}

function backupsOf(place: Place, objectStorage = place.objectStorage): Backups {
  const backups = new Backups({
    backupStorage,
    database: place.database,
    name: installationId,
    objectStorage,
    productVersion: "1.2.3",
  });
  closers.push(() => backups.close());
  return backups;
}

const headers = (key: string) => ({
  Authorization: `Bearer ${apiToken}`,
  "Content-Type": "application/json",
  "Idempotency-Key": key,
});

/** Publish one page with a public link, as a client does. */
async function publish(to: ExternalStorageRuntime, content: string) {
  const bytes = new TextEncoder().encode(content);
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  const planned = await to.app.fetch(new Request(`${origin}/api/v1/uploads`, {
    body: JSON.stringify({
      entryPath: "index.html",
      files: [{
        mediaType: "text/html; charset=utf-8",
        path: "index.html",
        sha256,
        size: bytes.byteLength,
      }],
      projectId: defaultProjectId,
    }),
    headers: headers(randomUUID()),
    method: "POST",
  }));
  const upload = uploadSchema.parse(await planned.json());
  const sent = await to.app.fetch(new Request(upload.files[0]?.uploadUrl ?? "", {
    body: bytes,
    headers: {Authorization: `Bearer ${apiToken}`},
    method: "PUT",
  }));
  expect(sent.ok).toBe(true);
  const committed = await to.app.fetch(new Request(upload.commitUrl, {
    body: JSON.stringify({target: {
      accessSetting: "public_link",
      kind: "new_artifact",
      name: `Page ${sha256.slice(0, 8)}`,
      tags: ["backup"],
    }}),
    headers: headers(randomUUID()),
    method: "POST",
  }));
  const {artifact, links} = publicationSchema.parse(await committed.json());
  return {
    id: artifact.id,
    sha256,
    url: links.version,
    versionId: artifact.currentVersionId,
  };
}

/** Let the page keep data and send events. */
async function declareRuntime(
  to: ExternalStorageRuntime,
  page: {readonly id: string; readonly versionId: string},
) {
  const response = await to.app.fetch(new Request(
    `${origin}/api/v1/artifacts/${page.id}/runtime?projectId=${defaultProjectId}`,
    {
      body: JSON.stringify({
        declaration: {capabilities: {presence: {}}, version: 2},
        expectedCurrentVersionId: page.versionId,
      }),
      headers: headers(randomUUID()),
      method: "PUT",
    },
  ));
  expect(response.status).toBe(200);
}

async function readPage(from: ExternalStorageRuntime, url: string): Promise<string> {
  const response = await from.app.fetch(new Request(url));
  expect(response.status).toBe(200);
  return response.text();
}

const allTables = `SELECT relname AS name FROM pg_class
  WHERE relnamespace = 'public'::regnamespace AND relkind = 'r'
  ORDER BY relname`;

/** Give the rows of each table in a fixed order. */
async function contentsOf({storage}: Place) {
  const names = tableNamesSchema.parse(await storage.rows(allTables));
  return Object.fromEntries(await Promise.all(names.map(async ({name}) => [
    name,
    await storage.rows(
      `SELECT row_to_json(backup_entry.*)::text AS row FROM "${name}" AS backup_entry ORDER BY 1`,
    ),
  ])));
}

/** Give the rules of each table, because a restore removes some for a time. */
const rulesOf = ({storage}: Place) => storage.rows(`
  SELECT conrelid::regclass::text AS place, conname AS name,
    pg_get_constraintdef(oid) AS rule
  FROM pg_constraint WHERE connamespace = 'public'::regnamespace
  UNION ALL
  SELECT tgrelid::regclass::text, tgname, tgenabled::text
  FROM pg_trigger WHERE NOT tgisinternal
  ORDER BY 1, 2`);

/** Change what one storage does, for the files of the installation. */
function withStorage(
  factory: ObjectStorageProviderFactory,
  change: (storage: ObjectStorageProvider) => Partial<ObjectStorageProvider>,
): ObjectStorageProviderFactory {
  return {
    ...factory,
    create: (id) => {
      const storage = factory.create(id);
      return {...storage, ...change(storage)};
    },
  };
}

test("OPS-016-B: a backup restores each row and each file into an empty installation", async () => {
  const first = await publish(runtime, "<p>first ü 'quoted' \\ page</p>");
  const second = await publish(runtime, `<p>${"second ".repeat(50_000)}</p>`);
  const event = (topic: string) => `INSERT INTO artifact_page_events
    (installation_id, artifact_id, principal_id, visitor_id, page, topic, value_json, expires_at)
    VALUES ('${installationId}', '${first.id}', 'person', 'visitor', 'page', '${topic}',
      '{"a": 1.50}', '2027-01-01T00:00:00.000Z')`;
  await declareRuntime(runtime, first);
  await source.storage.execute(event("before"));
  // These rows do not fit into one part of the backup.
  await source.storage.execute(`UPDATE artifact_page_events
    SET value_json = '"' || repeat('large ', 500000) || '"'`);
  await source.storage.execute(`INSERT INTO artifact_page_events
    (installation_id, artifact_id, principal_id, visitor_id, page, topic, value_json, expires_at)
    SELECT installation_id, artifact_id, principal_id, visitor_id, page, topic || copy, value_json, expires_at
    FROM artifact_page_events, generate_series(1, 6) AS copy`);

  const created = await backupsOf(source).create({now: new Date(), retentionDays});
  expect(created).toMatchObject({
    damagedFiles: [],
    files: 2,
    removedBackups: [],
    schemaVersion: requiredPostgresSchemaVersion,
  });
  const before = await contentsOf(source);

  const target = await createPlace();
  const rules = await rulesOf(target);
  await expect(backupsOf(target).restore(null)).resolves.toMatchObject({id: created.id});
  expect({
    ...await contentsOf(target),
    artifact_server_postgres_migrations: null,
  }).toEqual({...before, artifact_server_postgres_migrations: null});
  expect(await rulesOf(target)).toEqual(rules);

  const restored = await serve(target);
  expect(await readPage(restored, first.url)).toContain("first ü 'quoted' \\ page");
  expect(await readPage(restored, second.url)).toContain("second second");
  // The number of a new event comes after the numbers of the restored events.
  await target.storage.execute(event("after"));
  await publish(restored, "<p>third</p>");
});

test("a backup copies only new files, and an old backup leaves with the bytes that only it has", async () => {
  const backups = backupsOf(source);
  const blobs = async () => {
    const storage = backupStorage.create(`backup:${installationId}`);
    try {
      const found: string[] = [];
      for await (const sha256 of storage.backups.listBlobs()) found.push(sha256);
      return found;
    } finally {
      await storage.close();
    }
  };
  const removed = await publish(runtime, "<p>removed</p>");
  const now = Date.now();
  const first = await backups.create({now: new Date(now - 40 * day), retentionDays});
  expect(first).toMatchObject({copiedFiles: 1, files: 1});
  expect(await blobs()).toContain(removed.sha256);

  // A deletion of the page and its file, as the cleanup does it.
  await source.storage.execute(`DO $$ BEGIN
    SET LOCAL session_replication_role = replica;
    DELETE FROM manifest_entries;
  END $$`);
  const kept = await publish(runtime, "<p>kept</p>");
  const second = await backups.create({now: new Date(now - 20 * day), retentionDays});
  expect(second).toMatchObject({copiedFiles: 1, files: 1, removedBackups: []});
  const third = await backups.create({now: new Date(now), retentionDays});
  expect(third).toMatchObject({copiedFiles: 0, removedBackups: [first.id]});

  expect((await backups.list()).map(({id}) => id)).toEqual([second.id, third.id]);
  await expect(backups.newest()).resolves.toMatchObject({createdAt: new Date(now).toISOString()});
  expect(await blobs()).toContain(kept.sha256);
  expect(await blobs()).not.toContain(removed.sha256);
  await expect(backups.verify(second.id)).resolves.toMatchObject({damagedBlobs: []});
  await expect(backups.verify(first.id)).rejects.toThrow(`There is no backup ${first.id}.`);
});

test("a backup starts again when the service deletes a file during the copy", async () => {
  const page = await publish(runtime, "<p>deleted during the copy</p>");
  await publish(runtime, "<p>stays</p>");
  let attempts = 0;
  const storage = withStorage(source.objectStorage, ({blobs}) => ({
    blobs: {
      ...blobs,
      open: async (sha256) => {
        if (sha256 === page.sha256) {
          attempts += 1;
          await source.storage.execute(`DO $$ BEGIN
            SET LOCAL session_replication_role = replica;
            DELETE FROM manifest_entries WHERE sha256 = '${page.sha256}';
          END $$`);
          await blobs.remove(sha256);
        }
        return blobs.open(sha256);
      },
    },
  }));
  await expect(backupsOf(source, storage).create({now: new Date(), retentionDays}))
    .resolves.toMatchObject({damagedFiles: [], files: 1});
  expect(attempts).toBe(1);
});

test("OPS-016-F: a backup names a file that the storage lost, and keeps all other data", async () => {
  const lost = await publish(runtime, "<p>lost</p>");
  const kept = await publish(runtime, "<p>kept</p>");
  const files = source.objectStorage.create(installationId);
  closers.push(() => files.close());
  await files.blobs.remove(lost.sha256);
  const created = await backupsOf(source).create({now: new Date(), retentionDays});
  expect(created.damagedFiles).toMatchObject([{installationId, sha256: lost.sha256}]);

  const target = await createPlace();
  await backupsOf(target).restore(created.id);
  expect(await readPage(await serve(target), kept.url)).toBe("<p>kept</p>");
});

test("a failure of the storage stops the backup, and no list shows it", async () => {
  await publish(runtime, "<p>page</p>");
  const unavailable = withStorage(source.objectStorage, ({blobs}) => ({
    blobs: {...blobs, open: () => Promise.reject(new Error("The storage is closed."))},
  }));
  await expect(backupsOf(source, unavailable).create({now: new Date(), retentionDays}))
    .rejects.toThrow("The storage is closed.");
  await expect(backupsOf(source).list()).resolves.toEqual([]);
  await expect(backupsOf(source).newest()).resolves.toBeNull();
  await expect(backupsOf(source).restore(null)).rejects.toThrow("There is no backup.");
});

test("verify finds changed bytes, and a restore with them changes no row", async () => {
  const page = await publish(runtime, "<p>page</p>");
  const backups = backupsOf(source);
  const {id} = await backups.create({now: new Date(), retentionDays});
  const copies = backupStorage.create(`backup:${installationId}`);
  closers.push(() => copies.close());
  await copies.blobs.remove(page.sha256);
  await expect(backups.verify(null)).resolves
    .toMatchObject({damagedBlobs: [page.sha256], id});

  const target = await createPlace();
  await expect(backupsOf(target).restore(id)).rejects.toThrow("key does not exist");
  await expect(new PostgresBackup(target.database).findUsedTable()).resolves.toBeNull();
});

test("a restore refuses a database with data and another schema version", async () => {
  await publish(runtime, "<p>page</p>");
  const backups = backupsOf(source);
  const {id} = await backups.create({now: new Date(), retentionDays});
  await expect(backups.restore(id)).rejects.toThrow("The database is not empty");

  const copies = backupStorage.create(`backup:${installationId}`);
  closers.push(() => copies.close());
  const description = z.record(z.string(), z.json()).parse(
    JSON.parse(new TextDecoder().decode(await copies.backups.read(id))),
  );
  const older = "20200101T000000Z";
  await copies.backups.write(older, new TextEncoder().encode(
    JSON.stringify({...description, schemaVersion: 1}),
  ));
  await expect(backupsOf(await createPlace()).restore(older))
    .rejects.toThrow("Restore it with Artifact Server 1.2.3");
});

test("one backup runs at a time, and a limited role cannot make a partial backup", async () => {
  await publish(runtime, "<p>page</p>");
  const rows = new PostgresBackup(source.database);
  await rows.exclusively(async () => {
    await expect(backupsOf(source).create({now: new Date(), retentionDays}))
      .rejects.toThrow("Another process makes a backup of this database now.");
  });

  const limitedUrl = new URL(source.storage.databaseUrl);
  limitedUrl.username = `limited_${randomUUID().replaceAll("-", "")}`;
  limitedUrl.password = randomUUID();
  await source.storage.execute(`DO $$ BEGIN
    CREATE ROLE ${limitedUrl.username} LOGIN PASSWORD '${limitedUrl.password}';
    GRANT SELECT ON ALL TABLES IN SCHEMA public TO ${limitedUrl.username};
    ALTER TABLE artifacts ENABLE ROW LEVEL SECURITY;
  END $$`);
  const limited = await PostgresDatabase.open({
    maxConnections: 3,
    url: Redacted.make(limitedUrl.href),
  }, "validate");
  closers.push(() => limited.close());
  await expect(backupsOf({...source, database: limited})
    .create({now: new Date(), retentionDays})).rejects.toThrow("Query failed");
  await expect(backupsOf(source).list()).resolves.toEqual([]);
});

const commandEnvironment = (place: Place) => ({
  ARTIFACT_SERVER_BACKUP_S3_ACCESS_KEY_ID: environment.ARTIFACT_SERVER_TEST_S3_ACCESS_KEY,
  ARTIFACT_SERVER_BACKUP_S3_BUCKET: backupBucket,
  ARTIFACT_SERVER_BACKUP_S3_ENDPOINT: environment.ARTIFACT_SERVER_TEST_S3_ENDPOINT,
  ARTIFACT_SERVER_BACKUP_S3_FORCE_PATH_STYLE: "true",
  ARTIFACT_SERVER_BACKUP_S3_REGION: region,
  ARTIFACT_SERVER_BACKUP_S3_SECRET_ACCESS_KEY:
    environment.ARTIFACT_SERVER_TEST_S3_SECRET_KEY,
  ARTIFACT_SERVER_DATABASE_URL: place.storage.databaseUrl,
  ARTIFACT_SERVER_INSTALLATION_ID: installationId,
  ARTIFACT_SERVER_S3_ACCESS_KEY_ID: environment.ARTIFACT_SERVER_TEST_S3_ACCESS_KEY,
  ARTIFACT_SERVER_S3_BUCKET: place.bucket,
  ARTIFACT_SERVER_S3_ENDPOINT: environment.ARTIFACT_SERVER_TEST_S3_ENDPOINT,
  ARTIFACT_SERVER_S3_FORCE_PATH_STYLE: "true",
  ARTIFACT_SERVER_S3_REGION: region,
  ARTIFACT_SERVER_S3_SECRET_ACCESS_KEY: environment.ARTIFACT_SERVER_TEST_S3_SECRET_KEY,
});
const cli = path.join(repositoryRoot, "dist/cli/main.js");

test("the commands make, check, verify, and restore a backup", async () => {
  const page = await publish(runtime, "<p>from the command</p>");
  const command = async (place: Place, ...argv: string[]) => {
    const {stdout} = await run(process.execPath, [cli, "backup", ...argv], {
      env: {...process.env, ...commandEnvironment(place)},
    });
    return z.json().parse(JSON.parse(stdout));
  };
  await expect(command(source, "check")).rejects.toMatchObject({code: 1});
  await expect(command(source, "create")).resolves.toMatchObject({copiedFiles: 1});
  await expect(command(source, "check")).resolves.toMatchObject({current: true});
  await expect(command(source, "check", "--max-age-hours", "0.00001"))
    .rejects.toMatchObject({code: 1});
  await expect(command(source, "list")).resolves.toHaveLength(1);
  await expect(command(source, "verify")).resolves.toMatchObject({damagedBlobs: []});
  const target = await createPlace();
  await expect(command(target, "restore")).resolves.toMatchObject({files: 1});
  expect(await readPage(await serve(target), page.url)).toBe("<p>from the command</p>");
});

test("the schedule makes a backup without a person, and waits for the interval", async () => {
  await publish(runtime, "<p>page</p>");
  const start = () => {
    const child = spawn(process.execPath, [cli, "backup", "start"], {
      env: {...process.env, ...commandEnvironment(source)},
      stdio: ["ignore", "pipe", "inherit"],
    });
    let output = "";
    child.stdout.on("data", (chunk: Buffer) => {
      output += chunk.toString("utf8");
    });
    const ended = new Promise((resolve) => {
      child.once("exit", resolve);
    });
    return {
      output: () => output,
      stop: () => {
        child.kill("SIGTERM");
        return ended;
      },
    };
  };
  const first = start();
  await vi.waitFor(() => {
    expect(first.output()).toContain("backup.completed");
  }, {interval: 100, timeout: 20_000});
  await first.stop();
  const backups = backupsOf(source);
  await expect(backups.list()).resolves.toHaveLength(1);

  const second = start();
  await setTimeout(3_000);
  await second.stop();
  expect(second.output()).not.toContain("backup");
  await expect(backups.list()).resolves.toHaveLength(1);
});

test("the backup settings need another bucket than the files", async () => {
  const settings = commandEnvironment(source);
  const parse = (changes: NodeJS.ProcessEnv) =>
    Effect.runPromise(parseBackupConfiguration({...settings, ...changes}));
  await expect(parse({})).resolves.toMatchObject({
    intervalMilliseconds: day,
    name: installationId,
    retentionDays,
  });
  await expect(parse({ARTIFACT_SERVER_BACKUP_S3_BUCKET: source.bucket}))
    .rejects.toMatchObject({message: expect.stringContaining("another bucket")});
  await expect(parse({ARTIFACT_SERVER_BACKUP_S3_REGION: undefined}))
    .rejects.toMatchObject({field: "ARTIFACT_SERVER_BACKUP_S3_REGION"});
  await expect(parse({ARTIFACT_SERVER_BACKUP_RETENTION_DAYS: "0"}))
    .rejects.toMatchObject({field: "ARTIFACT_SERVER_BACKUP_RETENTION_DAYS"});
});
