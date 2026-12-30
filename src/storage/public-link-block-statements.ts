import {randomUUID} from "node:crypto";

import {z} from "zod";

import {PublicLinkBlocked} from "../core/errors.js";
import {accessSettings, type AccessSetting} from "../core/model.js";
import {
  type ChangePublicLinkBlock,
  type PublicLinkBlockRepository,
  publicLinkBlockSources,
} from "../core/public-link-block.js";
import {type SqliteBatch, type SqliteStatement, statement} from "./sqlite-statement.js";

const sourceSchema = z.enum([
  publicLinkBlockSources.administrator,
  publicLinkBlockSources.service,
]);
const activeBlockSchema = z.object({source: sourceSchema});
const blockRowSchema = z.object({
  artifactId: z.string(),
  artifactName: z.string(),
  blockedAt: z.string(),
  projectId: z.string(),
  projectName: z.string(),
  source: sourceSchema,
});

const activeBlock = `SELECT block.source AS source FROM public_link_blocks AS block
  WHERE block.installation_id = ? AND block.artifact_id = ? AND block.ended_at IS NULL`;

/** Whether a block that did not end names the installation and the artifact. */
export const hasActiveBlock = `EXISTS (${activeBlock})`;

/** Read the active block of an artifact, for {@link assertNotBlocked}. */
export const activeBlockStatement = (
  installationId: string,
  artifactId: string,
): SqliteStatement => statement(activeBlock, installationId, artifactId);

/** Refuse a public link for an artifact with a block. */
export function assertNotBlocked(
  accessSetting: AccessSetting,
  blocks: readonly object[],
): void {
  if (accessSetting !== accessSettings.publicLink) return;
  const [block] = activeBlockSchema.array().parse(blocks);
  if (block === undefined) return;
  throw new PublicLinkBlocked({
    message: block.source === publicLinkBlockSources.service
      ? "The operator of the service blocked the public link of this artifact."
      : "An admin blocked the public link of this artifact.",
  });
}

/** The live artifact of a command, only in the project and the installation. */
const liveArtifact = `artifact.id = ? AND artifact.project_id = ?
  AND artifact.deleted_at IS NULL
  AND EXISTS (
    SELECT 1 FROM projects AS project
    WHERE project.id = artifact.project_id AND project.installation_id = ?
  )`;

/**
 * Store the blocks of public links. Each statement is valid in SQLite, in D1,
 * and in Postgres, so the three databases use this one repository.
 */
export function createPublicLinkBlockRepository(
  batch: SqliteBatch,
  installationId: string,
): PublicLinkBlockRepository {
  /** End the active block of the artifact if it has this source. */
  const endBlock = (
    {artifactId, changedAt, principalId}: ChangePublicLinkBlock,
    source: ChangePublicLinkBlock["source"],
  ) => statement(
    `UPDATE public_link_blocks SET ended_at = ?, ended_by_principal_id = ?
     WHERE installation_id = ? AND artifact_id = ? AND source = ? AND ended_at IS NULL`,
    changedAt,
    principalId,
    installationId,
    artifactId,
    source,
  );

  return {
    block: async (command) => {
      const {artifactId, changedAt, principalId, projectId, source} = command;
      const artifact = [artifactId, projectId, installationId] as const;
      const results = await batch([
        // In Postgres this update also locks the row. A person who opens the
        // link at the same time waits here and then finds the block.
        statement(
          `UPDATE artifacts AS artifact
           SET access_setting = '${accessSettings.accountRequired}'
           WHERE ${liveArtifact}`,
          ...artifact,
        ),
        // The block of the operator replaces the block of an admin.
        ...source === publicLinkBlockSources.service
          ? [endBlock(command, publicLinkBlockSources.administrator)]
          : [],
        statement(
          `INSERT INTO public_link_blocks (
             id, installation_id, artifact_id, source, blocked_by_principal_id, blocked_at
           )
           SELECT CAST(? AS TEXT), CAST(? AS TEXT), artifact.id, CAST(? AS TEXT),
             CAST(? AS TEXT), CAST(? AS TEXT)
           FROM artifacts AS artifact
           WHERE ${liveArtifact} AND NOT ${hasActiveBlock}`,
          randomUUID(),
          installationId,
          source,
          principalId,
          changedAt,
          ...artifact,
          installationId,
          artifactId,
        ),
        statement(
          `SELECT artifact.id FROM artifacts AS artifact WHERE ${liveArtifact}`,
          ...artifact,
        ),
      ]);
      return results.at(-1)?.length === 1;
    },

    list: async ({cursor, limit}) => {
      const [rows] = await batch([statement(
        `SELECT artifact.id AS "artifactId", artifact.name AS "artifactName",
           project.id AS "projectId", project.name AS "projectName",
           block.source AS source, block.blocked_at AS "blockedAt"
         FROM public_link_blocks AS block
         INNER JOIN artifacts AS artifact ON artifact.id = block.artifact_id
         INNER JOIN projects AS project
           ON project.id = artifact.project_id
           AND project.installation_id = block.installation_id
         WHERE block.installation_id = ? AND block.ended_at IS NULL
           AND artifact.deleted_at IS NULL
           AND (CAST(? AS TEXT) IS NULL OR block.blocked_at < ?
             OR (block.blocked_at = ? AND artifact.id < ?))
         ORDER BY block.blocked_at DESC, artifact.id DESC
         LIMIT ?`,
        installationId,
        cursor?.createdAt ?? null,
        cursor?.createdAt ?? null,
        cursor?.createdAt ?? null,
        cursor?.id ?? null,
        limit + 1,
      )]);
      const found = blockRowSchema.array().parse(rows);
      const items = found.slice(0, limit);
      const last = items.at(-1);
      return {
        items,
        nextCursor: found.length > limit && last !== undefined
          ? {createdAt: last.blockedAt, id: last.artifactId}
          : null,
      };
    },

    unblock: async (command) => {
      const {artifactId, source} = command;
      const [before, , after] = await batch([
        activeBlockStatement(installationId, artifactId),
        endBlock(command, source),
        activeBlockStatement(installationId, artifactId),
      ]);
      if (after?.length === 1) return "other_source";
      return before?.length === 1 ? "unblocked" : "not_blocked";
    },
  };
}
