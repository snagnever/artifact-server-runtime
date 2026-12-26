import {DatabaseSync} from "node:sqlite";

import type {ArtifactLibraryRepository} from "../core/artifact-library.js";
import {createSqliteArtifactLibraryRepository} from "./artifact-library-statements.js";
import type {SqliteStatement} from "./sqlite-statement.js";

/**
 * Stores folders and pins in the SQLite database of one installation.
 *
 * `SqliteArtifactRepository` creates the tables, so open it on the same path
 * first.
 */
export class SqliteArtifactLibraryStorage {
  readonly #database: DatabaseSync;
  readonly repository: ArtifactLibraryRepository;

  constructor(databasePath: string) {
    const database = new DatabaseSync(databasePath, {
      allowExtension: false,
      enableForeignKeyConstraints: true,
      timeout: 5_000,
    });
    database.enableDefensive(true);
    database.exec("PRAGMA synchronous = FULL;");
    this.#database = database;
    this.repository = createSqliteArtifactLibraryRepository(
      async (statements) => this.#run(statements),
    );
  }

  close(): void {
    this.#database.close();
  }

  #run(statements: readonly SqliteStatement[]): readonly (readonly object[])[] {
    this.#database.exec("BEGIN IMMEDIATE;");
    try {
      const results = statements.map(({sql, values}) =>
        this.#database.prepare(sql).all(...values)
      );
      this.#database.exec("COMMIT;");
      return results;
    } catch (error) {
      this.#database.exec("ROLLBACK;");
      throw error;
    }
  }
}
