import {z} from "zod";

import type {
  ArtifactStatistics,
  ArtifactStatisticsRepository,
  ArtifactViewer,
  ListedArtifactStatistics,
} from "../core/artifact-statistics.js";
import {restrictedScopeParameters} from "./restricted-access-storage.js";
import {readableArtifact, type SqliteBatch, statement} from "./sqlite-statement.js";

/** The name of the setting that shows who opened an artifact. */
export const viewerActivitySetting = "viewer_activity";

// Postgres returns a sum and a count as text.
const countSchema = z.coerce.number().int().nonnegative();
const statisticsRowSchema = z.object({
  lastViewedAt: z.string().nullable(),
  people: countSchema,
  publicViews: countSchema,
  reuses: countSchema,
  views: countSchema,
});
const listedRowSchema = statisticsRowSchema.extend({
  artifactId: z.string(),
  name: z.string(),
  projectId: z.string(),
  projectName: z.string(),
});
const viewerRowSchema = z.object({
  lastViewedAt: z.string(),
  principalId: z.string(),
  views: countSchema,
});
const settingRowSchema = z.object({value: z.enum(["hidden", "shown"])});

const unused: ArtifactStatistics = {
  lastViewedAt: null,
  people: 0,
  publicViews: 0,
  reuses: 0,
  views: 0,
};

/** Read the statistics in the first row of a query of any database. */
export function statisticsFrom(rows: readonly unknown[] | undefined): ArtifactStatistics {
  return statisticsRowSchema.nullable().parse(rows?.[0] ?? null) ?? unused;
}

/** Read the rows of the list of an administrator. */
export function listedStatisticsFrom(
  rows: readonly unknown[] | undefined,
): readonly ListedArtifactStatistics[] {
  return listedRowSchema.array().parse(rows ?? []);
}

/** Read the members who opened an artifact. */
export function viewersFrom(rows: readonly unknown[] | undefined): readonly ArtifactViewer[] {
  return viewerRowSchema.array().parse(rows ?? []);
}

/** Read the setting. Without a row, owners see who opened their artifacts. */
export function viewerActivityFrom(rows: readonly unknown[] | undefined): boolean {
  return settingRowSchema.nullable().parse(rows?.[0] ?? null)?.value !== "hidden";
}

/** The stored value of the setting. */
export const viewerActivityValue = (shown: boolean) => shown ? "shown" : "hidden";

// An artifact can get a new owner, so the owner is compared in each read.
const statisticsColumns = `
  (SELECT coalesce(sum(viewer.views), 0) FROM artifact_viewers AS viewer
    WHERE viewer.artifact_id = artifact.id
      AND viewer.principal_id IS NOT artifact.owner_principal_id) AS views,
  (SELECT count(*) FROM artifact_viewers AS viewer
    WHERE viewer.artifact_id = artifact.id
      AND viewer.principal_id IS NOT artifact.owner_principal_id) AS people,
  (SELECT max(viewer.last_viewed_at) FROM artifact_viewers AS viewer
    WHERE viewer.artifact_id = artifact.id
      AND viewer.principal_id IS NOT artifact.owner_principal_id) AS lastViewedAt,
  (SELECT count(*) FROM artifact_origins AS origin
    JOIN artifacts AS copy ON copy.id = origin.artifact_id
    WHERE origin.template_artifact_id = artifact.id AND copy.deleted_at IS NULL
      AND copy.owner_principal_id IS NOT artifact.owner_principal_id) AS reuses,
  coalesce((SELECT opened.views FROM artifact_public_views AS opened
    WHERE opened.artifact_id = artifact.id), 0) AS publicViews`;

/** Store the statistics in SQLite, or in D1. Each change is one statement. */
export function createSqliteArtifactStatisticsRepository(
  batch: SqliteBatch,
): ArtifactStatisticsRepository {
  return {
    findViewerActivity: async () => {
      const [rows] = await batch([statement(
        "SELECT value FROM installation_settings WHERE name = ?",
        viewerActivitySetting,
      )]);
      return viewerActivityFrom(rows);
    },

    findStatistics: async (artifactId) => {
      const [rows] = await batch([statement(
        `SELECT ${statisticsColumns} FROM artifacts AS artifact WHERE artifact.id = ?`,
        artifactId,
      )]);
      return statisticsFrom(rows);
    },

    listStatistics: async (restrictedScope, limit) => {
      const [rows] = await batch([statement(
        `SELECT * FROM (
           SELECT artifact.id AS artifactId, artifact.name AS name,
             project.id AS projectId, project.name AS projectName,
             ${statisticsColumns}
           FROM artifacts AS artifact
           JOIN projects AS project ON project.id = artifact.project_id
           WHERE ${readableArtifact}
         )
         WHERE views > 0 OR publicViews > 0 OR reuses > 0
         ORDER BY views DESC, publicViews DESC, reuses DESC, artifactId
         LIMIT ?`,
        ...restrictedScopeParameters(restrictedScope),
        limit,
      )]);
      return listedStatisticsFrom(rows);
    },

    listViewers: async (artifactId, limit) => {
      const [rows] = await batch([statement(
        `SELECT viewer.principal_id AS principalId, viewer.views AS views,
           viewer.last_viewed_at AS lastViewedAt
         FROM artifact_viewers AS viewer
         JOIN artifacts AS artifact ON artifact.id = viewer.artifact_id
         WHERE viewer.artifact_id = ?
           AND viewer.principal_id IS NOT artifact.owner_principal_id
         ORDER BY viewer.last_viewed_at DESC, viewer.principal_id
         LIMIT ?`,
        artifactId,
        limit,
      )]);
      return viewersFrom(rows);
    },

    recordPublicView: async (artifactId) => {
      await batch([statement(
        `INSERT INTO artifact_public_views (artifact_id, views)
         SELECT artifact.id, 1 FROM artifacts AS artifact
         WHERE artifact.id = ? AND artifact.deleted_at IS NULL
         ON CONFLICT (artifact_id) DO UPDATE SET views = views + 1`,
        artifactId,
      )]);
    },

    recordView: async ({artifactId, principalId, viewedAt}) => {
      await batch([statement(
        `INSERT INTO artifact_viewers (artifact_id, principal_id, views, last_viewed_at)
         SELECT artifact.id, ?, 1, ? FROM artifacts AS artifact
         WHERE artifact.id = ? AND artifact.deleted_at IS NULL
         ON CONFLICT (artifact_id, principal_id) DO UPDATE SET
           views = views + 1, last_viewed_at = excluded.last_viewed_at`,
        principalId,
        viewedAt,
        artifactId,
      )]);
    },

    setViewerActivity: async ({changedAt, principalId, shown}) => {
      await batch([statement(
        `INSERT INTO installation_settings (
           name, value, changed_at, changed_by_principal_id
         ) VALUES (?, ?, ?, ?)
         ON CONFLICT (name) DO UPDATE SET value = excluded.value,
           changed_at = excluded.changed_at,
           changed_by_principal_id = excluded.changed_by_principal_id`,
        viewerActivitySetting,
        viewerActivityValue(shown),
        changedAt,
        principalId,
      )]);
    },
  };
}
