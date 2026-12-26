import {z} from "zod";

import type {PresenceEntry, StoredPageEvent} from "../core/page-presence.js";
import type {RenewPresence, SendPageEvent} from "../core/ports.js";

/*
 * The statements for presence and events that SQLite and Cloudflare D1 share.
 * Each comment gives the parameters in their order.
 */

export const pagePresenceQueries = {
  /** Time. */
  deleteEvents: "DELETE FROM artifact_page_events WHERE expires_at <= ?",
  /** Time. */
  deletePresence: "DELETE FROM artifact_presence WHERE expires_at <= ?",
  /** Artifact. */
  findLastEvent:
    "SELECT max(number) AS number FROM artifact_page_events WHERE artifact_id = ?",
  /** The parameters of `eventParameters`. */
  insertEvent: `
    INSERT INTO artifact_page_events (
      artifact_id, principal_id, visitor_id, page, topic, value_json, expires_at
    )
    SELECT ?, ?, ?, ?, ?, ?, ?
    WHERE (
      SELECT count(*) FROM artifact_page_events
      WHERE artifact_id = ? AND principal_id = ? AND expires_at > ?
    ) < ?
    RETURNING number`,
  /** Artifact, number, time, limit. */
  listEvents: `
    SELECT number, page, topic, value_json AS valueJson, visitor_id AS visitorId
    FROM artifact_page_events
    WHERE artifact_id = ? AND number > ? AND expires_at > ?
    ORDER BY number LIMIT ?`,
  /** Artifact, time, limit. */
  listPresence: `
    SELECT state_json AS stateJson, visitor_id AS visitorId
    FROM artifact_presence
    WHERE artifact_id = ? AND expires_at > ?
    ORDER BY visitor_id LIMIT ?`,
  /** The parameters of `presenceParameters`. */
  renew: `
    INSERT INTO artifact_presence (
      artifact_id, principal_id, visitor_id, state_json, expires_at
    ) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT (artifact_id, principal_id) DO UPDATE SET
      expires_at = excluded.expires_at,
      state_json = CASE ? WHEN 'replace' THEN excluded.state_json ELSE state_json END`,
} as const;

/** The parameters of `insertEvent`. */
export function eventParameters(command: SendPageEvent): readonly (number | string)[] {
  const {artifactId, principalId} = command;
  return [
    artifactId,
    principalId,
    command.visitorId,
    command.page,
    command.topic,
    JSON.stringify(command.value),
    command.expiresAt,
    artifactId,
    principalId,
    command.sentAt,
    command.maximumEvents,
  ];
}

/** The parameters of `renew`. */
export function presenceParameters(command: RenewPresence): readonly string[] {
  return [
    command.artifactId,
    command.principalId,
    command.visitorId,
    JSON.stringify(command.state ?? {}),
    command.expiresAt,
    command.state === null ? "keep" : "replace",
  ];
}

const presenceRowsSchema = z.array(z.object({
  stateJson: z.string(),
  visitorId: z.string(),
}));
// Postgres returns a large integer as text.
const eventNumberSchema = z.coerce.number().int().positive();
const eventRowsSchema = z.array(z.object({
  number: eventNumberSchema,
  page: z.string(),
  topic: z.string(),
  valueJson: z.string(),
  visitorId: z.string(),
}));
const lastEventRowsSchema = z.tuple([z.object({number: eventNumberSchema.nullable()})]);

/** Convert the rows of `listPresence`. */
export function presenceFromRows(rows: readonly unknown[]): readonly PresenceEntry[] {
  return presenceRowsSchema.parse(rows).map(({stateJson, visitorId}) => ({
    state: JSON.parse(stateJson),
    visitorId,
  }));
}

/** Convert the rows of `listEvents`. */
export function eventsFromRows(rows: readonly unknown[]): readonly StoredPageEvent[] {
  return eventRowsSchema.parse(rows).map(
    ({number, page, topic, valueJson, visitorId}) =>
      ({number, page, topic, value: JSON.parse(valueJson), visitorId}),
  );
}

/** Convert the one row of `findLastEvent`. */
export function lastEventFromRows(rows: readonly unknown[]): number | null {
  return lastEventRowsSchema.parse(rows)[0].number;
}
