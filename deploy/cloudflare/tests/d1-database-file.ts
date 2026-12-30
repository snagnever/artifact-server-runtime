import {readdir} from "node:fs/promises";
import {join} from "node:path";
import {DatabaseSync} from "node:sqlite";

/**
 * Finds the D1 database file that a stopped or running Worker persisted.
 *
 * The runtime keeps its own `metadata.sqlite` in the same directory, and the
 * order of a directory listing is not fixed. Only the schema table identifies
 * the file of the application.
 */
export async function findD1DatabaseFile(directory: string): Promise<string> {
  const entries = await readdir(directory, {
    recursive: true,
    withFileTypes: true,
  });
  const found = entries
    .filter((entry) =>
      entry.isFile() && entry.name.endsWith(".sqlite") &&
      entry.parentPath.includes("D1")
    )
    .map((entry) => join(entry.parentPath, entry.name))
    .find((candidate) => {
      const database = new DatabaseSync(candidate, {readOnly: true});
      try {
        return database.prepare(`
          SELECT name FROM sqlite_master
          WHERE type = 'table' AND name = 'artifact_server_schema'
        `).get() !== undefined;
      } finally {
        database.close();
      }
    });
  if (found === undefined) {
    throw new Error("The Worker did not persist a local D1 database file.");
  }
  return found;
}
