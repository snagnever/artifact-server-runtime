import {Effect} from "effect";
import {SqlClient} from "effect/unstable/sql/SqlClient";

import type {PresenceEntry, StoredPageEvent} from "../core/page-presence.js";
import type {
  PagePresenceRepository,
  RenewPresence,
  SendPageEvent,
} from "../core/ports.js";
import {
  eventsFromRows,
  lastEventFromRows,
  presenceFromRows,
} from "./page-presence-queries.js";
import type {PostgresDatabase} from "./postgres-database.js";

/**
 * Stores the presence and the events of pages in one trusted installation of a
 * shared Postgres database.
 */
export class PostgresPagePresenceRepository implements PagePresenceRepository {
  readonly #database: PostgresDatabase;
  readonly #installationId: string;

  constructor(database: PostgresDatabase, installationId: string) {
    this.#database = database;
    this.#installationId = installationId;
  }

  async deleteExpired(now: string): Promise<void> {
    const parameters = [this.#installationId, now];
    // Another replica can delete the same rows, so neither waits for them.
    await this.#query(
      `DELETE FROM artifact_presence
       WHERE (installation_id, artifact_id, principal_id) IN (
         SELECT installation_id, artifact_id, principal_id FROM artifact_presence
         WHERE installation_id = $1 AND expires_at <= $2
         FOR UPDATE SKIP LOCKED
       )`,
      parameters,
    );
    await this.#query(
      `DELETE FROM artifact_page_events
       WHERE number IN (
         SELECT number FROM artifact_page_events
         WHERE installation_id = $1 AND expires_at <= $2
         FOR UPDATE SKIP LOCKED
       )`,
      parameters,
    );
  }

  async findLastEvent(artifactId: string): Promise<number | null> {
    const [row] = await this.#query(
      `SELECT max(number) AS "number" FROM artifact_page_events
       WHERE installation_id = $1 AND artifact_id = $2`,
      [this.#installationId, artifactId],
    );
    return lastEventFromRows([row]);
  }

  async listEvents(
    artifactId: string,
    after: number,
    now: string,
    limit: number,
  ): Promise<readonly StoredPageEvent[]> {
    return eventsFromRows(await this.#query(
      `SELECT number AS "number", page AS "page", topic AS "topic",
         value_json AS "valueJson", visitor_id AS "visitorId"
       FROM artifact_page_events
       WHERE installation_id = $1 AND artifact_id = $2
         AND number > $3 AND expires_at > $4
       ORDER BY number LIMIT $5`,
      [this.#installationId, artifactId, after, now, limit],
    ));
  }

  async listPresence(
    artifactId: string,
    now: string,
    limit: number,
  ): Promise<readonly PresenceEntry[]> {
    return presenceFromRows(await this.#query(
      `SELECT state_json AS "stateJson", visitor_id AS "visitorId"
       FROM artifact_presence
       WHERE installation_id = $1 AND artifact_id = $2 AND expires_at > $3
       ORDER BY visitor_id LIMIT $4`,
      [this.#installationId, artifactId, now, limit],
    ));
  }

  async renewPresence(command: RenewPresence): Promise<void> {
    await this.#query(
      `INSERT INTO artifact_presence (
         installation_id, artifact_id, principal_id, visitor_id, state_json, expires_at
       ) VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (installation_id, artifact_id, principal_id) DO UPDATE SET
         expires_at = excluded.expires_at,
         state_json = CASE $7 WHEN 'replace'
           THEN excluded.state_json ELSE artifact_presence.state_json END`,
      [
        this.#installationId,
        command.artifactId,
        command.principalId,
        command.visitorId,
        JSON.stringify(command.state ?? {}),
        command.expiresAt,
        command.state === null ? "keep" : "replace",
      ],
    );
  }

  /**
   * The lock gives the events of one artifact the order of their numbers, and
   * makes the count exact when several replicas send events.
   */
  async sendEvent(command: SendPageEvent): Promise<boolean> {
    const installationId = this.#installationId;
    const {artifactId, principalId} = command;
    return this.#database.run(Effect.gen(function*() {
      const sql = yield* SqlClient;
      return yield* sql.withTransaction(Effect.gen(function*() {
        yield* sql`SELECT pg_advisory_xact_lock(
          hashtextextended(${`page-events:${installationId}:${artifactId}`}, 0)
        )`;
        const stored = yield* sql`INSERT INTO artifact_page_events (
            installation_id, artifact_id, principal_id, visitor_id, page, topic,
            value_json, expires_at
          )
          SELECT ${installationId}, ${artifactId}, ${principalId},
            ${command.visitorId}, ${command.page}, ${command.topic},
            ${JSON.stringify(command.value)}, ${command.expiresAt}
          WHERE (
            SELECT count(*) FROM artifact_page_events
            WHERE installation_id = ${installationId}
              AND artifact_id = ${artifactId} AND principal_id = ${principalId}
              AND expires_at > ${command.sentAt}
          ) < ${command.maximumEvents}
          RETURNING number`;
        return stored.length === 1;
      }));
    }));
  }

  #query(
    statement: string,
    parameters: readonly (number | string)[],
  ): Promise<readonly object[]> {
    return this.#database.run(Effect.gen(function*() {
      const sql = yield* SqlClient;
      return yield* sql.unsafe<object>(statement, parameters);
    }));
  }
}
