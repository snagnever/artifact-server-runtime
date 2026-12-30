import {Effect} from "effect";
import {SqlClient} from "effect/unstable/sql/SqlClient";
import {z} from "zod";

import type {PostgresDatabase} from "./postgres-database.js";
import {requiredPostgresSchemaVersion} from "./postgres-migrations.js";

/** The history of the migrations stays with the database that ran them. */
const migrationTable = "artifact_server_postgres_migrations";
const backupLock = "artifact_server.backup";

/** One chunk has about this many characters, so the memory is bounded. */
const chunkCharacters = 8 * 1024 * 1024;
const maximumFetchedRows = 5_000;

const nameRowsSchema = z.array(z.object({name: z.string()}));
const textRowsSchema = z.array(z.object({row: z.string()}));
const lockRowsSchema = z.tuple([z.object({locked: z.boolean()})]);
const countRowsSchema = z.tuple([z.object({used: z.boolean()})]);
const constraintRowsSchema = z.array(z.object({
  definition: z.string(),
  name: z.string(),
  table: z.string(),
}));
const sequenceRowsSchema = z.array(z.object({
  column: z.string(),
  sequence: z.string(),
  table: z.string(),
}));

/** One file that a record of an installation names. */
export const backupFileSchema = z.object({
  installationId: z.string(),
  sha256: z.string(),
  size: z.coerce.number().int().nonnegative(),
});
export type BackupFile = z.infer<typeof backupFileSchema>;

/** The rows of one table, and the chunks that the caller stored for them. */
export interface DumpedTable<Chunk> {
  readonly chunks: readonly Chunk[];
  readonly name: string;
  readonly rows: number;
}

/** Everything that one snapshot of the database has. */
export interface DatabaseDump<Chunk> {
  readonly files: DumpedTable<Chunk>;
  readonly schemaVersion: number;
  readonly tables: readonly DumpedTable<Chunk>[];
}

/** Another process makes a backup of the same database now. */
export class BackupRunningError extends Error {
  constructor() {
    super("Another process makes a backup of this database now.");
    this.name = "BackupRunningError";
  }
}

const quoted = (name: string) => `"${name.replaceAll("\"", "\"\"")}"`;

const storedFiles = `SELECT json_build_object(
    'installationId', stored.installation_id,
    'sha256', stored.sha256,
    'size', stored.size
  )::text AS row
  FROM (
    SELECT installation_id, sha256, size FROM manifest_entries
    UNION
    SELECT installation_id, sha256, size_bytes FROM artifact_files
    WHERE upload_expires_at IS NULL
    UNION
    SELECT generator.installation_id, file ->> 'sha256', CAST(file ->> 'size' AS BIGINT)
    FROM artifact_generators AS generator,
      json_array_elements(generator.files_json::json) AS file
  ) AS stored
  ORDER BY stored.installation_id, stored.sha256`;

/**
 * The rows of a complete database, for each installation in it. The code reads
 * the tables from the database, so a new table needs no change here. The role
 * must own the tables, because Postgres limits the role of the service.
 */
export class PostgresBackup {
  readonly #database: PostgresDatabase;

  constructor(database: PostgresDatabase) {
    this.#database = database;
  }

  /**
   * Do the work while no other process does it. The lock has its own
   * connection, so the work can use many transactions.
   */
  async exclusively<Result>(work: () => Promise<Result>): Promise<Result> {
    return this.#database.run(Effect.gen(function*() {
      const sql = yield* SqlClient;
      return yield* sql.withTransaction(Effect.gen(function*() {
        // Some hosts close a transaction that waits without a statement.
        yield* sql`SET LOCAL idle_in_transaction_session_timeout = 0`;
        const [{locked}] = lockRowsSchema.parse(yield* sql`
          SELECT pg_try_advisory_xact_lock(hashtextextended(${backupLock}, 0)) AS locked`);
        if (!locked) return yield* Effect.fail(new BackupRunningError());
        return yield* Effect.tryPromise({
          catch: (cause) => cause instanceof Error ? cause : new Error(String(cause)),
          try: work,
        });
      }));
    }));
  }

  /** Give each row of one moment to the caller, as JSON arrays. */
  dump<Chunk>(store: (json: string) => Promise<Chunk>): Promise<DatabaseDump<Chunk>> {
    return this.#database.run(Effect.gen(function*() {
      const sql = yield* SqlClient;
      return yield* sql.withTransaction(Effect.gen(function*() {
        yield* sql`SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY`;
        yield* sql`SET LOCAL statement_timeout = 0`;
        // Postgres then refuses a query that would hide a row from this role.
        yield* sql`SET LOCAL row_security = off`;
        const tables: DumpedTable<Chunk>[] = [];
        for (const name of yield* readTables()) {
          tables.push(yield* dumpRows(
            name,
            `SELECT row_to_json(backup_entry.*)::text AS row FROM ${quoted(name)} AS backup_entry`,
            store,
          ));
        }
        return {
          files: yield* dumpRows("files", storedFiles, store),
          schemaVersion: requiredPostgresSchemaVersion,
          tables,
        };
      }));
    }));
  }

  /** Tell if a record names this file now. */
  async namesFile(file: BackupFile): Promise<boolean> {
    const rows = await this.#database.run(Effect.gen(function*() {
      const sql = yield* SqlClient;
      return yield* sql.unsafe<object>(
        `SELECT EXISTS (
          SELECT 1 FROM (${storedFiles}) AS file
          WHERE file.row::json ->> 'installationId' = $1 AND file.row::json ->> 'sha256' = $2
        ) AS used`,
        [file.installationId, file.sha256],
      );
    }));
    return countRowsSchema.parse(rows)[0].used;
  }

  /** Name one table that has a row. A restore needs an empty database. */
  findUsedTable(): Promise<string | null> {
    return this.#database.run(Effect.gen(function*() {
      const sql = yield* SqlClient;
      for (const name of yield* readTables()) {
        const rows = yield* sql.unsafe<object>(
          `SELECT EXISTS (SELECT 1 FROM ${quoted(name)}) AS used`,
        );
        if (countRowsSchema.parse(rows)[0].used) return name;
      }
      return null;
    }));
  }

  /**
   * Write the rows into an empty database with the same schema version. All
   * tables get their rows in one transaction. The references go away for this
   * time, and Postgres then checks each row when they come back.
   */
  load<Chunk>(
    tables: readonly DumpedTable<Chunk>[],
    read: (chunk: Chunk) => Promise<string>,
  ): Promise<void> {
    return this.#database.run(Effect.gen(function*() {
      const sql = yield* SqlClient;
      yield* sql.withTransaction(Effect.gen(function*() {
        yield* sql`SET LOCAL statement_timeout = 0`;
        yield* sql`SET LOCAL row_security = off`;
        const known = new Set(yield* readTables());
        const unknown = tables.find(({name}) => !known.has(name));
        if (unknown !== undefined || known.size !== tables.length) {
          return yield* Effect.fail(new Error(
            `The backup and the database do not have the same tables${
              unknown === undefined ? "" : `, for example ${unknown.name}`
            }.`,
          ));
        }
        const references = constraintRowsSchema.parse(yield* sql`
          SELECT source.relname AS table, reference.conname AS name,
            pg_get_constraintdef(reference.oid) AS definition
          FROM pg_constraint AS reference
          JOIN pg_class AS source ON source.oid = reference.conrelid
          WHERE reference.contype = 'f'
            AND reference.connamespace = 'public'::regnamespace
          ORDER BY source.relname, reference.conname`);
        for (const {name, table} of references) {
          yield* sql.unsafe(`ALTER TABLE ${quoted(table)} DROP CONSTRAINT ${quoted(name)}`);
        }
        for (const {chunks, name} of tables) {
          yield* sql.unsafe(`ALTER TABLE ${quoted(name)} DISABLE TRIGGER USER`);
          for (const chunk of chunks) {
            const json = yield* Effect.tryPromise({
              catch: (cause) => cause instanceof Error ? cause : new Error(String(cause)),
              try: () => read(chunk),
            });
            yield* sql.unsafe(
              `INSERT INTO ${quoted(name)} OVERRIDING SYSTEM VALUE
               SELECT * FROM json_populate_recordset(NULL::${quoted(name)}, $1::text::json)`,
              [json],
            );
          }
          yield* sql.unsafe(`ALTER TABLE ${quoted(name)} ENABLE TRIGGER USER`);
        }
        for (const {definition, name, table} of references) {
          yield* sql.unsafe(
            `ALTER TABLE ${quoted(table)} ADD CONSTRAINT ${quoted(name)} ${definition}`,
          );
        }
        yield* continueSequences();
        return undefined;
      }));
    }));
  }
}

const readTables = Effect.fn("PostgresBackup.readTables")(function*() {
  const sql = yield* SqlClient;
  return nameRowsSchema.parse(yield* sql`SELECT relname AS name FROM pg_class
    WHERE relnamespace = 'public'::regnamespace AND relkind = 'r'
      AND relname <> ${migrationTable}
    ORDER BY relname`).map(({name}) => name);
});

/** Read one query with a cursor, and store its rows in chunks. */
const dumpRows = Effect.fn("PostgresBackup.dumpRows")(function*<Chunk>(
  name: string,
  query: string,
  store: (json: string) => Promise<Chunk>,
) {
  const sql = yield* SqlClient;
  const chunks: Chunk[] = [];
  let count = 0;
  let waiting: string[] = [];
  let characters = 0;
  const finishChunk = Effect.fn("PostgresBackup.finishChunk")(function*() {
    if (waiting.length === 0) return;
    const json = `[${waiting.join(",")}]`;
    waiting = [];
    characters = 0;
    chunks.push(yield* Effect.tryPromise({
      catch: (cause) => cause instanceof Error ? cause : new Error(String(cause)),
      try: () => store(json),
    }));
  });
  yield* sql.unsafe(`DECLARE backup_rows NO SCROLL CURSOR FOR ${query}`);
  let next = 100;
  while (true) {
    const rows = textRowsSchema.parse(
      yield* sql.unsafe<object>(`FETCH ${next} FROM backup_rows`),
    );
    if (rows.length === 0) break;
    let fetched = 0;
    for (const {row} of rows) {
      waiting.push(row);
      fetched += row.length;
      characters += row.length;
      if (characters >= chunkCharacters) yield* finishChunk();
    }
    count += rows.length;
    // Large rows come in small groups, so one answer has a bounded size too.
    next = Math.max(1, Math.min(
      maximumFetchedRows,
      Math.floor(chunkCharacters / 2 / Math.max(1, fetched / rows.length)),
    ));
  }
  yield* finishChunk();
  yield* sql`CLOSE backup_rows`;
  return {chunks, name, rows: count} satisfies DumpedTable<Chunk>;
});

/** A new row gets a number after the last number of the restored rows. */
const continueSequences = Effect.fn("PostgresBackup.continueSequences")(function*() {
  const sql = yield* SqlClient;
  const sequences = sequenceRowsSchema.parse(yield* sql`
    SELECT relation.relname AS table, field.attname AS column,
      pg_get_serial_sequence(quote_ident(relation.relname), field.attname) AS sequence
    FROM pg_class AS relation
    JOIN pg_attribute AS field ON field.attrelid = relation.oid
    WHERE relation.relnamespace = 'public'::regnamespace AND relation.relkind = 'r'
      AND relation.relname <> ${migrationTable} AND field.attnum > 0 AND NOT field.attisdropped
      AND pg_get_serial_sequence(quote_ident(relation.relname), field.attname) IS NOT NULL`);
  for (const {column, sequence, table} of sequences) {
    yield* sql.unsafe(
      `SELECT setval($1::regclass, GREATEST(MAX(${quoted(column)}), 1), MAX(${
        quoted(column)
      }) IS NOT NULL) FROM ${quoted(table)}`,
      [sequence],
    );
  }
});
