import {Effect} from "effect";
import {SqlClient} from "effect/unstable/sql/SqlClient";
import {z} from "zod";

import type {PostgresDatabase} from "./postgres-database.js";
import {enterInstallation} from "./postgres-row-security.js";

const tableRowsSchema = z.array(z.object({name: z.string()}));
const referenceRowsSchema = z.array(z.object({source: z.string(), target: z.string()}));

/** The tables that {@link PostgresWorkspaceDeletion.finish} empties at the end. */
const lastTables: ReadonlySet<string> = new Set(["blob_removals", "workspaces"]);

/**
 * The deletion of the rows of one workspace. It reads the tables and their
 * references from the database, so a new table does not need a change here.
 */
export class PostgresWorkspaceDeletion {
  readonly #database: PostgresDatabase;

  constructor(database: PostgresDatabase) {
    this.#database = database;
  }

  /**
   * Delete each row of the workspace, but keep its place in the catalog. Each
   * table has its own transaction, so a repeated command continues the work.
   */
  deleteRows(installationId: string): Promise<void> {
    return this.#database.run(Effect.gen(function*() {
      const sql = yield* SqlClient;
      // The current version is the only reference that closes a circle.
      yield* sql.withTransaction(Effect.andThen(
        enterInstallation(installationId),
        sql`UPDATE artifacts SET current_version_id = NULL
          WHERE installation_id = ${installationId} AND current_version_id IS NOT NULL`,
      ));
      for (const table of yield* readDeletionOrder()) {
        yield* sql.withTransaction(Effect.andThen(
          enterInstallation(installationId),
          sql`DELETE FROM ${sql(table)} WHERE installation_id = ${installationId}`,
        ));
      }
    }));
  }

  /** Remove the workspace from the catalog. Its name is free again. */
  finish(installationId: string): Promise<void> {
    return this.#database.run(Effect.gen(function*() {
      const sql = yield* SqlClient;
      yield* sql.withTransaction(Effect.gen(function*() {
        yield* enterInstallation(installationId);
        for (const table of lastTables) {
          yield* sql`DELETE FROM ${sql(table)} WHERE installation_id = ${installationId}`;
        }
        // A reference stops this if a table still has a row of the workspace.
        yield* sql`DELETE FROM artifact_installations WHERE id = ${installationId}`;
      }));
    }));
  }
}

/** Put each table before the tables that it references. */
const readDeletionOrder = Effect.fn("PostgresWorkspaceDeletion.readDeletionOrder")(
  function*() {
    const sql = yield* SqlClient;
    const tables = tableRowsSchema.parse(yield* sql`SELECT relation.relname AS name
      FROM pg_class AS relation
      JOIN pg_attribute AS field ON field.attrelid = relation.oid
      WHERE relation.relnamespace = 'public'::regnamespace AND relation.relkind = 'r'
        AND field.attname = 'installation_id' AND NOT field.attisdropped
      ORDER BY relation.relname`)
      .map(({name}) => name)
      .filter((name) => !lastTables.has(name));
    const references = referenceRowsSchema.parse(yield* sql`SELECT
        source.relname AS source, target.relname AS target
      FROM pg_constraint AS reference
      JOIN pg_class AS source ON source.oid = reference.conrelid
      JOIN pg_class AS target ON target.oid = reference.confrelid
      WHERE reference.contype = 'f' AND NOT reference.condeferrable
        AND source.oid <> target.oid`);
    return orderBySource(tables, references);
  },
);

/** Order the names so that no name comes after a name that it references. */
export function orderBySource(
  names: readonly string[],
  references: readonly {readonly source: string; readonly target: string}[],
): readonly string[] {
  const waiting = new Set(names);
  const ordered: string[] = [];
  while (waiting.size > 0) {
    const free = [...waiting].filter((name) =>
      !references.some(({source, target}) => target === name && waiting.has(source)));
    if (free.length === 0) {
      throw new Error(`These tables reference each other: ${[...waiting].join(", ")}.`);
    }
    for (const name of free) waiting.delete(name);
    ordered.push(...free);
  }
  return ordered;
}
