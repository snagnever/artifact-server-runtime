import type {Workspace} from "../core/workspace.js";
import type {ObjectStorageProviderFactory} from "../storage/object-storage-provider.js";
import type {PostgresDatabase} from "../storage/postgres-database.js";
import {PostgresWorkspaceCatalog} from "../storage/postgres-workspace-catalog.js";
import {PostgresWorkspaceDeletion} from "../storage/postgres-workspace-deletion.js";

/** After this time, no process still serves a workspace that somebody removed. */
const removalSettleMilliseconds = 10 * 60 * 1_000;

/** Give the last time of removal of the workspaces that can be deleted now. */
export function workspacesRemovedBefore(now: Date, deletedBefore?: string): string {
  const settled = new Date(now.getTime() - removalSettleMilliseconds).toISOString();
  return deletedBefore === undefined || settled < deletedBefore ? settled : deletedBefore;
}

/** The permanent deletion of a removed workspace: its rows and its files. */
export class WorkspaceDeletion {
  readonly #catalog: PostgresWorkspaceCatalog;
  readonly #objectStorage: ObjectStorageProviderFactory;
  readonly #rows: PostgresWorkspaceDeletion;

  constructor({database, objectStorage}: {
    readonly database: PostgresDatabase;
    readonly objectStorage: ObjectStorageProviderFactory;
  }) {
    this.#catalog = new PostgresWorkspaceCatalog(database);
    this.#objectStorage = objectStorage;
    this.#rows = new PostgresWorkspaceDeletion(database);
  }

  /**
   * Delete one workspace that somebody removed before this time. The catalog
   * keeps it until the end, so a deletion that stopped can continue.
   */
  async delete({installationId}: Workspace, removedBefore: string): Promise<boolean> {
    if (!await this.#catalog.startDeletion(installationId, removedBefore)) return false;
    await this.#rows.deleteRows(installationId);
    const storage = this.#objectStorage.create(installationId);
    try {
      await storage.removeAll();
    } finally {
      await storage.close();
    }
    await this.#rows.finish(installationId);
    return true;
  }
}
