import type {PagePresenceRepository} from "../../../src/core/ports.js";
import {
  eventParameters,
  eventsFromRows,
  lastEventFromRows,
  pagePresenceQueries,
  presenceFromRows,
  presenceParameters,
} from "../../../src/storage/page-presence-queries.js";

/** Store the presence and the events of pages in one D1 database. */
export function createD1PagePresenceRepository(
  database: D1Database,
): PagePresenceRepository {
  return {
    deleteExpired: async (now) => {
      await database.batch([
        database.prepare(pagePresenceQueries.deletePresence).bind(now),
        database.prepare(pagePresenceQueries.deleteEvents).bind(now),
      ]);
    },
    findLastEvent: async (artifactId) =>
      lastEventFromRows(
        (await database.prepare(pagePresenceQueries.findLastEvent).bind(artifactId).all()).results,
      ),
    listEvents: async (artifactId, after, now, limit) =>
      eventsFromRows(
        (await database.prepare(pagePresenceQueries.listEvents)
          .bind(artifactId, after, now, limit).all()).results,
      ),
    listPresence: async (artifactId, now, limit) =>
      presenceFromRows(
        (await database.prepare(pagePresenceQueries.listPresence)
          .bind(artifactId, now, limit).all()).results,
      ),
    renewPresence: async (command) => {
      await database.prepare(pagePresenceQueries.renew)
        .bind(...presenceParameters(command)).run();
    },
    sendEvent: async (command) =>
      await database.prepare(pagePresenceQueries.insertEvent)
        .bind(...eventParameters(command)).first() !== null,
  };
}
