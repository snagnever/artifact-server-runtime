import {z} from "zod";

import type {AiConnection, AiConnectionRepository} from "../core/ai-connections.js";
import {type SqliteBatch, statement} from "./sqlite-statement.js";

const connectionRowSchema = z.object({
  app: z.string(),
  firstConnectedAt: z.string(),
  lastConnectedAt: z.string(),
});

/** Read the connections in the rows of any database. */
export function aiConnectionsFrom(
  rows: readonly unknown[] | undefined,
): readonly AiConnection[] {
  return connectionRowSchema.array().parse(rows ?? []);
}

/** Store the connections in SQLite, or in D1. Each change is one statement. */
export function createSqliteAiConnectionRepository(
  batch: SqliteBatch,
): AiConnectionRepository {
  return {
    listAiConnections: async (principalIds) => {
      const [rows] = await batch([statement(
        `SELECT app, min(first_connected_at) AS firstConnectedAt,
           max(last_connected_at) AS lastConnectedAt
         FROM ai_connections
         WHERE principal_id IN (${principalIds.map(() => "?").join(", ")})
         GROUP BY app
         ORDER BY lastConnectedAt DESC, app`,
        ...principalIds,
      )]);
      return aiConnectionsFrom(rows);
    },

    recordAiConnection: async ({app, connectedAt, maximumApps, principalId}) => {
      await batch([statement(
        `INSERT INTO ai_connections (
           principal_id, app, first_connected_at, last_connected_at
         )
         SELECT ?, ?, ?, ?
         WHERE (
           SELECT count(*) FROM ai_connections WHERE principal_id = ? AND app <> ?
         ) < ?
         ON CONFLICT (principal_id, app) DO UPDATE SET
           last_connected_at = max(last_connected_at, excluded.last_connected_at)`,
        principalId,
        app,
        connectedAt,
        connectedAt,
        principalId,
        app,
        maximumApps,
      )]);
    },
  };
}
