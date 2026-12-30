import {randomUUID} from "node:crypto";

import {z} from "zod";

import type {DeletedDataRepository} from "../core/deleted-data.js";
import {blobRemovalLock} from "./blob-removal-schema.js";
import {type SqliteBatch, type SqliteStatement, statement} from "./sqlite-statement.js";

type Dialect = "postgres" | "sqlite";

const artifactRowsSchema = z.array(z.object({id: z.string()}));
const blobRowsSchema = z.array(z.object({sha256: z.string()}));
const removalRowsSchema = z.array(z.object({
  claimId: z.string(),
  state: z.enum(["removed", "removing"]),
}));

/**
 * The setting with the time of the update that added the removal. An artifact
 * that a person deleted before it waits from this time.
 */
export const removalStartSetting = "deleted_data_removal_started_at";

/** Record the start for an installation that already has data. */
export const removalStartStatement = `INSERT INTO installation_settings
    (name, value, changed_at, changed_by_principal_id)
  SELECT '${removalStartSetting}', now.at, now.at, 'system'
  FROM (SELECT strftime('%Y-%m-%dT%H:%M:%fZ', 'now') AS at) AS now
  WHERE EXISTS (SELECT 1 FROM artifacts WHERE deleted_at IS NOT NULL)
  ON CONFLICT (name) DO NOTHING`;

/** The same record for each installation of a shared Postgres database. */
export const postgresRemovalStartStatement = `INSERT INTO installation_settings
    (installation_id, name, value, changed_at, changed_by_principal_id)
  SELECT DISTINCT installation_id, '${removalStartSetting}', now.at, now.at, 'system'
  FROM artifacts, (
    SELECT to_char(now() AT TIME ZONE 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS at
  ) AS now
  WHERE deleted_at IS NOT NULL
  ON CONFLICT (installation_id, name) DO NOTHING`;

/**
 * The tables with the records of one artifact, in an order that keeps each
 * reference valid. The records without this column have their own statements.
 */
const artifactTables = [
  "comment_mentions",
  "comment_watch_items",
  "comment_watches",
  "comment_threads",
  "artifact_page_questions",
  "artifact_page_events",
  "artifact_presence",
  "artifact_collection_revisions",
  "artifact_document_write_counts",
  "artifact_document_batches",
  "artifact_documents",
  "artifact_files",
  "artifact_visitors",
  "artifact_runtime_changes",
  "artifact_runtime",
  "artifact_page_reports",
  "artifact_public_views",
  "artifact_viewers",
  "artifact_pins",
  "artifact_folder_items",
  "artifact_templates",
  "project_design_systems",
  "artifact_generators",
  "artifact_origins",
  "artifact_tags",
  "content_bootstraps",
  "content_sessions",
  "public_link_blocks",
  "idempotency_records",
  "actions",
  "git_history_mappings",
  "git_history_jobs",
  "git_history_repositories",
] as const;

/** The condition for the rows of one installation, and its value. */
function installationCondition(dialect: Dialect, installationId: string) {
  const postgres = dialect === "postgres";
  return {
    own: (alias: string) => postgres ? `${alias}.installation_id = ? AND ` : "",
    owner: postgres ? [installationId] : [],
    postgres,
  };
}

/**
 * Remove deleted data. SQLite, D1, and Postgres use the same statements. A
 * Postgres table holds many installations, so each statement names one there.
 */
export function createDeletedDataRepository(
  batch: SqliteBatch,
  installationId: string,
  dialect: Dialect = "sqlite",
): DeletedDataRepository {
  const {own, owner, postgres} = installationCondition(dialect, installationId);
  const jsonFingerprints = postgres
    ? "SELECT file ->> 'sha256' FROM artifact_generators AS generator, json_array_elements(generator.files_json::json) AS file"
    : "SELECT json_extract(file.value, '$.sha256') FROM artifact_generators AS generator, json_each(generator.files_json) AS file";

  /** Whether a record names the file of a removal. */
  const named = `(EXISTS (
      SELECT 1 FROM manifest_entries AS entry
      WHERE ${own("entry")}entry.sha256 = removal.sha256
    ) OR removal.sha256 IN (
      SELECT stored.sha256 FROM artifact_files AS stored
      WHERE ${own("stored")}stored.upload_expires_at IS NULL
    ) OR removal.sha256 IN (
      ${jsonFingerprints} WHERE ${own("generator")}generator.files_json <> '[]'
    ))`;
  const namedValues = [...owner, ...owner, ...owner];
  /** One bounded selection, with the oldest claims first. */
  const ready = `removal.sha256 IN (
    SELECT candidate.sha256 FROM blob_removals AS candidate
    WHERE ${own("candidate")}(candidate.state = 'waiting'
      OR (candidate.state = 'removing' AND candidate.changed_at <= ?))
    ORDER BY candidate.state, candidate.sha256
    LIMIT ?
  )`;

  return {
    claimBlobs: async ({claimedAt, limit, staleBefore}) => {
      const claimId = `claim_${randomUUID()}`;
      const results = await batch([
        // A new record holds the shared lock until its transaction ends.
        ...postgres
          ? [statement(
            `SELECT pg_advisory_xact_lock(${blobRemovalLock("CAST(? AS TEXT)")})`,
            installationId,
          )]
          : [],
        statement(
          `DELETE FROM blob_removals AS removal
           WHERE ${own("removal")}removal.state = 'waiting' AND ${ready} AND ${named}`,
          ...owner,
          ...owner,
          staleBefore,
          limit,
          ...namedValues,
        ),
        statement(
          `UPDATE blob_removals AS removal
           SET state = 'removing', claim_id = ?, changed_at = ?
           WHERE ${own("removal")}${ready} AND NOT ${named}`,
          claimId,
          claimedAt,
          ...owner,
          ...owner,
          staleBefore,
          limit,
          ...namedValues,
        ),
        statement(
          `SELECT removal.sha256 AS sha256 FROM blob_removals AS removal
           WHERE ${own("removal")}removal.claim_id = ? ORDER BY removal.sha256`,
          ...owner,
          claimId,
        ),
      ]);
      return {
        claimId,
        fingerprints: blobRowsSchema.parse(results.at(-1)).map(({sha256}) => sha256),
      };
    },

    endBlobRemoval: async (fingerprint, claimId) => {
      await batch([statement(
        `DELETE FROM blob_removals AS removal
         WHERE ${own("removal")}removal.sha256 = ? AND removal.claim_id = ?`,
        ...owner,
        fingerprint,
        claimId,
      )]);
    },

    findBlobRemoval: async (fingerprint) => {
      const [rows] = await batch([statement(
        `SELECT removal.claim_id AS "claimId", removal.state AS state
         FROM blob_removals AS removal
         WHERE ${own("removal")}removal.sha256 = ? AND removal.state <> 'waiting'`,
        ...owner,
        fingerprint,
      )]);
      const [row] = removalRowsSchema.parse(rows);
      return row === undefined
        ? null
        : {claimId: row.claimId, finished: row.state === "removed"};
    },

    finishBlobRemoval: async (fingerprint, claimId, finishedAt) => {
      await batch([statement(
        `UPDATE blob_removals AS removal SET state = 'removed', changed_at = ?
         WHERE ${own("removal")}removal.sha256 = ? AND removal.claim_id = ?`,
        finishedAt,
        ...owner,
        fingerprint,
        claimId,
      )]);
    },

    forgetRemovedBlobs: async (before) => {
      await batch([statement(
        `DELETE FROM blob_removals AS removal
         WHERE ${own("removal")}removal.state = 'removed' AND removal.changed_at <= ?`,
        ...owner,
        before,
      )]);
    },

    listDeletedArtifacts: async (deletedBefore, limit) => {
      const [rows] = await batch([statement(
        `SELECT artifact.id AS id FROM artifacts AS artifact
         WHERE ${own("artifact")}artifact.deleted_at <= ?
           AND NOT EXISTS (
             SELECT 1 FROM installation_settings AS start
             WHERE ${own("start")}start.name = '${removalStartSetting}'
               AND start.value > ?
           )
           -- The deletion of the Git copy needs its coordinates.
           AND NOT EXISTS (
             SELECT 1 FROM git_history_repositories AS repository
             WHERE ${own("repository")}repository.artifact_id = artifact.id
               AND repository.status <> 'deleted'
           )
         ORDER BY artifact.deleted_at, artifact.id LIMIT ?`,
        ...owner,
        deletedBefore,
        ...owner,
        deletedBefore,
        ...owner,
        limit,
      )]);
      return artifactRowsSchema.parse(rows).map(({id}) => id);
    },

    removeArtifact: async (artifactId) => {
      await batch(artifactRemovalStatements(dialect, installationId, artifactId));
    },
  };
}

/** Remove each record of one artifact, in an order that keeps each reference valid. */
export function artifactRemovalStatements(
  dialect: Dialect,
  installationId: string,
  artifactId: string,
): readonly SqliteStatement[] {
  const {own, owner, postgres} = installationCondition(dialect, installationId);
  const jsonThreads = postgres
    ? "json_array_elements_text(dispatch.thread_ids_json::json) AS listed(value)"
    : "json_each(dispatch.thread_ids_json) AS listed";
  const removeFrom = (table: string): SqliteStatement =>
    statement(
      `DELETE FROM ${table} AS gone WHERE ${own("gone")}gone.artifact_id = ?`,
      ...owner,
      artifactId,
    );
  const versions = `SELECT version.id FROM versions AS version
    WHERE ${own("version")}version.artifact_id = ?`;
  const threads = `SELECT thread.id FROM comment_threads AS thread
    WHERE ${own("thread")}thread.artifact_id`;
  const byVersion = [...owner, ...owner, artifactId];
  return [
    // A dispatch keeps the names of its people and the text of its sender.
    statement(
      `UPDATE comment_threads AS thread SET dispatch_id = NULL
       WHERE ${own("thread")}thread.artifact_id = ?`,
      ...owner,
      artifactId,
    ),
    statement(
      `DELETE FROM agent_dispatches AS dispatch
       WHERE ${own("dispatch")}dispatch.kind = 'comments'
         AND EXISTS (SELECT 1 FROM ${jsonThreads} WHERE listed.value IN (${threads} = ?))
         AND NOT EXISTS (SELECT 1 FROM ${jsonThreads} WHERE listed.value IN (${threads} <> ?))`,
      ...owner,
      ...owner,
      artifactId,
      ...owner,
      artifactId,
    ),
    statement(
      `DELETE FROM git_history_budget_reservations AS gone
       WHERE ${own("gone")}gone.job_id IN (
         SELECT job.id FROM git_history_jobs AS job
         WHERE ${own("job")}job.artifact_id = ?
       )`,
      ...byVersion,
    ),
    statement(
      `DELETE FROM artifact_origins AS gone
       WHERE ${own("gone")}gone.template_artifact_id = ?`,
      ...owner,
      artifactId,
    ),
    ...artifactTables.map(removeFrom),
    ...postgres ? [removeFrom("public_link_reports")] : [],
    // The cleanup of the uploads removes these staged files from the store.
    statement(
      `UPDATE staged_uploads AS upload
       SET status = 'open', committed_version_id = NULL
       WHERE ${own("upload")}upload.committed_version_id IN (${versions})`,
      ...byVersion,
    ),
    statement(
      `DELETE FROM manifest_entries AS gone
       WHERE ${own("gone")}gone.version_id IN (${versions})`,
      ...byVersion,
    ),
    statement(
      `UPDATE artifacts AS artifact SET current_version_id = NULL
       WHERE ${own("artifact")}artifact.id = ?`,
      ...owner,
      artifactId,
    ),
    removeFrom("versions"),
    statement(
      `DELETE FROM artifacts AS artifact WHERE ${own("artifact")}artifact.id = ?`,
      ...owner,
      artifactId,
    ),
  ];
}
