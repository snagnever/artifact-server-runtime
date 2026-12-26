import {DatabaseSync} from "node:sqlite";

import type {PresenceEntry, StoredPageEvent} from "../core/page-presence.js";
import type {
  PagePresenceRepository,
  RenewPresence,
  SendPageEvent,
} from "../core/ports.js";
import {
  eventParameters,
  eventsFromRows,
  lastEventFromRows,
  pagePresenceQueries,
  presenceFromRows,
  presenceParameters,
} from "./page-presence-queries.js";

/**
 * Stores the presence and the events of pages in the SQLite database of one
 * installation.
 *
 * `SqliteArtifactRepository` creates the tables and deletes the rows of a
 * deleted artifact, so open it on the same path first.
 */
export class SqlitePagePresenceRepository implements PagePresenceRepository {
  readonly #database: DatabaseSync;

  constructor(databasePath: string) {
    this.#database = new DatabaseSync(databasePath, {
      allowExtension: false,
      enableForeignKeyConstraints: true,
      timeout: 5_000,
    });
    this.#database.enableDefensive(true);
    // A crash can lose these rows, because they live for one minute at most.
    this.#database.exec("PRAGMA synchronous = NORMAL;");
  }

  close(): void {
    this.#database.close();
  }

  async deleteExpired(now: string): Promise<void> {
    this.#database.prepare(pagePresenceQueries.deletePresence).run(now);
    this.#database.prepare(pagePresenceQueries.deleteEvents).run(now);
  }

  async findLastEvent(artifactId: string): Promise<number | null> {
    return lastEventFromRows(
      this.#database.prepare(pagePresenceQueries.findLastEvent).all(artifactId),
    );
  }

  async listEvents(
    artifactId: string,
    after: number,
    now: string,
    limit: number,
  ): Promise<readonly StoredPageEvent[]> {
    return eventsFromRows(
      this.#database.prepare(pagePresenceQueries.listEvents)
        .all(artifactId, after, now, limit),
    );
  }

  async listPresence(
    artifactId: string,
    now: string,
    limit: number,
  ): Promise<readonly PresenceEntry[]> {
    return presenceFromRows(
      this.#database.prepare(pagePresenceQueries.listPresence)
        .all(artifactId, now, limit),
    );
  }

  async renewPresence(command: RenewPresence): Promise<void> {
    this.#database.prepare(pagePresenceQueries.renew).run(...presenceParameters(command));
  }

  async sendEvent(command: SendPageEvent): Promise<boolean> {
    return this.#database.prepare(pagePresenceQueries.insertEvent)
      .get(...eventParameters(command)) !== undefined;
  }
}
