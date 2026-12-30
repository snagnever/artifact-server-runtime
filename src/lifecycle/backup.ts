import {gunzipSync, gzipSync} from "node:zlib";

import {Effect} from "effect";
import {z} from "zod";

import type {BlobStore, StoredBlob} from "../core/ports.js";
import {isStoredObjectAbsent, bytesWrite, CloudObjectIntegrityError} from
  "../storage/cloud-object-storage.js";
import type {
  ObjectStorageProvider,
  ObjectStorageProviderFactory,
} from "../storage/object-storage-provider.js";
import {type BackupFile, backupFileSchema, type DatabaseDump, PostgresBackup} from
  "../storage/postgres-backup.js";
import type {PostgresDatabase} from "../storage/postgres-database.js";
import {requiredPostgresSchemaVersion} from "../storage/postgres-migrations.js";
import {FileVerificationError, verifiedBlobStream} from "../storage/verified-file.js";

const chunkSchema = z.object({
  sha256: z.string(),
  size: z.number().int().nonnegative(),
}).strict();
const dumpedTableSchema = z.object({
  chunks: z.array(chunkSchema).readonly(),
  name: z.string(),
  rows: z.number().int().nonnegative(),
}).strict();
/** The description of one backup. All other bytes are blobs that it names. */
const backupSchema = z.object({
  createdAt: z.iso.datetime(),
  damagedFiles: z.array(backupFileSchema),
  files: dumpedTableSchema,
  format: z.literal(1),
  productVersion: z.string(),
  schemaVersion: z.number().int().positive(),
  tables: z.array(dumpedTableSchema).readonly(),
}).strict();
type StoredBackup = z.infer<typeof backupSchema>;
type Chunk = z.infer<typeof chunkSchema>;

/** Where the backups come from and where they stay. */
export interface BackupConfiguration {
  /** The storage with the backups. It is not the storage of the service. */
  readonly backupStorage: ObjectStorageProviderFactory;
  readonly database: PostgresDatabase;
  /** The backups of two services with different names stay apart. */
  readonly name: string;
  /** The storage with the files that the service uses. */
  readonly objectStorage: ObjectStorageProviderFactory;
  readonly productVersion: string;
}

/** One backup as the commands show it. */
export interface BackupSummary {
  readonly createdAt: string;
  /** Files that a record names, but that the storage did not have. */
  readonly damagedFiles: readonly BackupFile[];
  readonly files: number;
  readonly id: string;
  readonly rows: number;
  readonly schemaVersion: number;
}

export interface CreatedBackup extends BackupSummary {
  /** The files that no older backup had. */
  readonly copiedFiles: number;
  /** The old backups that the retention time removed. */
  readonly removedBackups: readonly string[];
}

export interface VerifiedBackup extends BackupSummary {
  /** The fingerprints whose bytes are absent or different. */
  readonly damagedBlobs: readonly string[];
}

const simultaneousCopies = 8;
const simultaneousInstallations = 32;
const maximumSnapshots = 3;
const millisecondsPerDay = 86_400_000;

/** Makes, checks, and restores the backups of one database with its files. */
export class Backups {
  readonly #configuration: BackupConfiguration;
  readonly #rows: PostgresBackup;
  readonly #sources = new Map<string, ObjectStorageProvider>();
  readonly #target: ObjectStorageProvider;

  constructor(configuration: BackupConfiguration) {
    this.#configuration = configuration;
    this.#rows = new PostgresBackup(configuration.database);
    this.#target = configuration.backupStorage.create(`backup:${configuration.name}`);
  }

  async close(): Promise<void> {
    await Promise.all([this.#target, ...this.#sources.values()].map((storage) =>
      storage.close()
    ));
  }

  /**
   * Make one backup, and then remove the backups that are too old. The new
   * backup exists only after each of its bytes is in the storage.
   */
  create(options: {
    readonly now: Date;
    readonly retentionDays: number;
  }): Promise<CreatedBackup> {
    return this.#rows.exclusively(async () => {
      const stored = await this.#storedBlobs();
      const {copiedFiles, damagedFiles, dump} = await this.#copy(stored);
      const id = backupId(options.now);
      const backup: StoredBackup = {
        createdAt: options.now.toISOString(),
        damagedFiles,
        files: dump.files,
        format: 1,
        productVersion: this.#configuration.productVersion,
        schemaVersion: dump.schemaVersion,
        tables: dump.tables,
      };
      await this.#target.backups.write(
        id,
        new TextEncoder().encode(JSON.stringify(backup)),
      );
      return {
        ...summary(id, backup),
        copiedFiles,
        removedBackups: await this.#removeOld(id, new Date(
          options.now.getTime() - options.retentionDays * millisecondsPerDay,
        )),
      };
    });
  }

  /** Give the newest backup, if there is one. */
  async newest(): Promise<BackupSummary | null> {
    const id = (await this.#ids()).at(-1);
    return id === undefined ? null : summary(id, await this.#read(id));
  }

  /** Give each backup. The newest one is the last. */
  async list(): Promise<readonly BackupSummary[]> {
    const ids = await this.#ids();
    return Effect.runPromise(Effect.forEach(
      ids,
      (id) => Effect.promise(async () => summary(id, await this.#read(id))),
      {concurrency: simultaneousCopies},
    ));
  }

  /** Read each byte of one backup and compare it with its fingerprint. */
  async verify(id: string | null): Promise<VerifiedBackup> {
    const found = await this.#find(id);
    const damaged = new Set<string>();
    const check = async (blob: StoredBlob) => {
      try {
        await readAll(this.#target.blobs, blob);
      } catch (cause) {
        if (!isDamaged(cause)) throw cause;
        damaged.add(blob.sha256);
      }
    };
    await each(blobsOf(found.backup), check);
    await this.#eachFileGroup(found.backup, async (files) => {
      await each(files.filter(({sha256}) => !damaged.has(sha256)), check);
    }, damaged);
    return {...summary(found.id, found.backup), damagedBlobs: [...damaged].toSorted()};
  }

  /**
   * Write one backup into an empty database and copy its files back. A file
   * that the storage already has stays, so a failed restore can start again.
   */
  async restore(id: string | null): Promise<BackupSummary> {
    const found = await this.#find(id);
    const {backup} = found;
    if (backup.schemaVersion !== requiredPostgresSchemaVersion) {
      throw new Error(
        `The backup has the schema version ${backup.schemaVersion}, and this version of Artifact Server needs ${requiredPostgresSchemaVersion}. Restore it with Artifact Server ${backup.productVersion}, and then run the migrations.`,
      );
    }
    const used = await this.#rows.findUsedTable();
    if (used !== null) {
      throw new Error(
        `The database is not empty: the table ${used} has rows. Restore into a new database after its migrations.`,
      );
    }
    const absent = new Set(backup.damagedFiles.map(fileKey));
    await this.#eachFileGroup(backup, (files) =>
      each(files.filter((file) => !absent.has(fileKey(file))), async (file) => {
        const blobs = this.#source(file.installationId).blobs;
        if (await hasBlob(blobs, file)) return;
        await blobs.put(await this.#target.blobs.open(file.sha256));
      }));
    await this.#rows.load(backup.tables, (chunk) => this.#readChunk(chunk));
    return summary(found.id, backup);
  }

  /**
   * Copy the rows and the new files. The rows are from one moment, and the
   * service can delete a file after it. Then a second snapshot is necessary.
   */
  async #copy(stored: Set<string>): Promise<{
    readonly copiedFiles: number;
    readonly damagedFiles: BackupFile[];
    readonly dump: DatabaseDump<Chunk>;
  }> {
    let copiedFiles = 0;
    for (let snapshot = 1; snapshot <= maximumSnapshots; snapshot += 1) {
      const absent: BackupFile[] = [];
      // Each snapshot starts after the one before it.
      // eslint-disable-next-line no-await-in-loop
      const dump = await this.#rows.dump((json) => this.#storeChunk(json, stored));
      // eslint-disable-next-line no-await-in-loop
      await this.#eachFileGroup(dump, async (files) => {
        await each(files.filter(({sha256}) => !stored.has(sha256)), async (file) => {
          if (stored.has(file.sha256)) return;
          try {
            await this.#target.blobs.put(
              await this.#source(file.installationId).blobs.open(file.sha256),
            );
            stored.add(file.sha256);
            copiedFiles += 1;
          } catch (cause) {
            if (!isDamaged(cause)) throw cause;
            absent.push(file);
          }
        });
      });
      // eslint-disable-next-line no-await-in-loop
      const named = await Promise.all(absent.map((file) => this.#rows.namesFile(file)));
      if (named.every(Boolean)) {
        // Another installation can have the same bytes in a good state.
        const damagedFiles = absent.filter(({sha256}) => !stored.has(sha256));
        return {copiedFiles, damagedFiles, dump};
      }
    }
    throw new Error("The service deleted files during each attempt. Make the backup again.");
  }

  async #storeChunk(json: string, stored: Set<string>): Promise<Chunk> {
    const write = bytesWrite(gzipSync(json));
    if (!stored.has(write.sha256)) {
      await this.#target.blobs.put(write);
      stored.add(write.sha256);
    }
    return {sha256: write.sha256, size: write.size};
  }

  async #readChunk(chunk: Chunk): Promise<string> {
    return gunzipSync(await readBytes(this.#target.blobs, chunk)).toString("utf8");
  }

  /** Give the named files in groups, so the memory is bounded. */
  async #eachFileGroup(
    {files}: {readonly files: {readonly chunks: readonly Chunk[]}},
    use: (files: readonly BackupFile[]) => Promise<void>,
    damaged: ReadonlySet<string> = new Set(),
  ): Promise<void> {
    for (const chunk of files.chunks) {
      if (damaged.has(chunk.sha256)) continue;
      // eslint-disable-next-line no-await-in-loop
      const rows = z.array(backupFileSchema).parse(JSON.parse(await this.#readChunk(chunk)));
      // eslint-disable-next-line no-await-in-loop
      await use(rows);
    }
  }

  /** Remove the old backups, and then the blobs that no other backup names. */
  async #removeOld(newest: string, before: Date): Promise<readonly string[]> {
    const limit = backupId(before);
    const ids = await this.#ids();
    const old = ids.filter((id) => id < limit && id !== newest);
    if (old.length === 0) return [];
    const used = new Set<string>();
    const readChunks = new Set<string>();
    for (const id of ids) {
      if (old.includes(id)) continue;
      // eslint-disable-next-line no-await-in-loop
      const backup = await this.#read(id);
      for (const {sha256} of blobsOf(backup)) used.add(sha256);
      const chunks = backup.files.chunks.filter(({sha256}) => !readChunks.has(sha256));
      for (const {sha256} of chunks) readChunks.add(sha256);
      // eslint-disable-next-line no-await-in-loop
      await this.#eachFileGroup({files: {chunks}}, (files) => {
        for (const {sha256} of files) used.add(sha256);
        return Promise.resolve();
      });
    }
    // The descriptions go first, so each listed backup always has its bytes.
    await each(old, (id) => this.#target.backups.remove(id));
    let unused: string[] = [];
    const removeUnused = () => each(unused, (sha256) => this.#target.blobs.remove(sha256));
    for await (const sha256 of this.#target.backups.listBlobs()) {
      if (used.has(sha256)) continue;
      unused.push(sha256);
      if (unused.length === 1_000) {
        // eslint-disable-next-line no-await-in-loop
        await removeUnused();
        unused = [];
      }
    }
    await removeUnused();
    return old;
  }

  async #storedBlobs(): Promise<Set<string>> {
    const stored = new Set<string>();
    for await (const sha256 of this.#target.backups.listBlobs()) stored.add(sha256);
    return stored;
  }

  async #ids(): Promise<readonly string[]> {
    const ids: string[] = [];
    for await (const id of this.#target.backups.list()) ids.push(id);
    return ids.toSorted();
  }

  async #find(id: string | null) {
    const ids = await this.#ids();
    const found = id === null ? ids.at(-1) : ids.find((known) => known === id);
    if (found === undefined) {
      throw new Error(id === null ? "There is no backup." : `There is no backup ${id}.`);
    }
    return {backup: await this.#read(found), id: found};
  }

  async #read(id: string): Promise<StoredBackup> {
    const text = new TextDecoder().decode(await this.#target.backups.read(id));
    return backupSchema.parse(JSON.parse(text));
  }

  /** The files come in the order of the installations, so few stay open. */
  #source(installationId: string): ObjectStorageProvider {
    const known = this.#sources.get(installationId);
    if (known !== undefined) return known;
    const created = this.#configuration.objectStorage.create(installationId);
    this.#sources.set(installationId, created);
    if (this.#sources.size > simultaneousInstallations) {
      const [oldest] = this.#sources;
      if (oldest !== undefined) {
        this.#sources.delete(oldest[0]);
        void oldest[1].close();
      }
    }
    return created;
  }
}

/** The name of a backup is its time in UTC: 20261230T061500Z. */
function backupId(date: Date): string {
  return `${date.toISOString().slice(0, 19).replaceAll(/[-:]/gu, "")}Z`;
}

function summary(id: string, backup: StoredBackup): BackupSummary {
  return {
    createdAt: backup.createdAt,
    damagedFiles: backup.damagedFiles,
    files: backup.files.rows,
    id,
    rows: backup.tables.reduce((sum, {rows}) => sum + rows, 0),
    schemaVersion: backup.schemaVersion,
  };
}

function blobsOf({files, tables}: StoredBackup): readonly Chunk[] {
  return [...files.chunks, ...tables.flatMap(({chunks}) => chunks)];
}

const fileKey = ({installationId, sha256}: BackupFile) => `${installationId}:${sha256}`;

function isDamaged(cause: unknown): boolean {
  return cause instanceof CloudObjectIntegrityError ||
    cause instanceof FileVerificationError ||
    isStoredObjectAbsent(cause);
}

async function hasBlob(blobs: BlobStore, {sha256, size}: StoredBlob): Promise<boolean> {
  try {
    return (await blobs.inspect(sha256)).size === size;
  } catch (cause) {
    if (isDamaged(cause)) return false;
    throw cause;
  }
}

async function readAll(blobs: BlobStore, {sha256}: Pick<StoredBlob, "sha256">): Promise<void> {
  const body = verifiedBlobStream(await blobs.open(sha256), sha256);
  await body.pipeTo(new WritableStream());
}

async function readBytes(
  blobs: BlobStore,
  {sha256}: Pick<StoredBlob, "sha256">,
): Promise<Uint8Array> {
  const body = verifiedBlobStream(await blobs.open(sha256), sha256);
  return new Uint8Array(await new Response(body).arrayBuffer());
}

/** Do the work for each item, with few items at the same time. */
function each<Item>(
  items: readonly Item[],
  work: (item: Item) => Promise<void>,
): Promise<void> {
  return Effect.runPromise(Effect.forEach(
    items,
    (item) => Effect.tryPromise({catch: (cause) => cause, try: () => work(item)}),
    {concurrency: simultaneousCopies, discard: true},
  ));
}
