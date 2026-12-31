import type {
  ArtifactFolder,
  ArtifactLibraryRepository,
  FolderChangeAuthor,
} from "../core/artifact-library.js";
import {artifactActionKinds} from "../core/model.js";
import {
  chosenIconColumn,
  folderNameOutcome,
  folderRowSchema,
  listedFolderRowSchema,
  pinnedRowSchema,
} from "./artifact-library-row.js";
import {createSqliteAiConnectionRepository} from "./ai-connection-statements.js";
import {createSqliteArtifactStatisticsRepository} from "./artifact-statistics-statements.js";
import {createSqliteArtifactTemplateRepository} from "./artifact-template-statements.js";
import {createSqliteAppearanceRepository} from "./appearance-statements.js";
import {createSqliteDesignSystemRepository} from "./design-system-statements.js";
import {createSqliteGeneratorRepository} from "./generator-statements.js";
import {createSqlitePageReportRepository} from "./page-report-statements.js";
import {
  readableArtifact,
  readableArtifactParameters,
  type SqliteBatch,
  statement,
} from "./sqlite-statement.js";

const folderColumns = `folder.id AS id, folder.project_id AS projectId,
  folder.name AS name, folder.created_at AS createdAt`;

const authorValues = (author: FolderChangeAuthor) =>
  [author.principalId, author.authorizedByPrincipalId, author.changedAt] as const;

const folderAction = `INSERT INTO artifact_folder_actions (
    id, project_id, folder_id, folder_name, action, principal_id,
    authorized_by_principal_id, created_at
  )
  SELECT lower(hex(randomblob(16))), folder.project_id, folder.id,`;

const foldersWithIdOrName = (
  projectId: string,
  folderId: string,
  nameKey: string,
) =>
  statement(
    `SELECT ${folderColumns} FROM artifact_folders AS folder
     WHERE folder.project_id = ? AND (folder.id = ? OR folder.name_key = ?)`,
    projectId,
    folderId,
    nameKey,
  );

/**
 * Store folders, pins, templates, page reports, design systems, generators, and
 * statistics in SQLite, or in D1.
 *
 * D1 has no transaction that spans a read and a later write. Each change is
 * therefore one batch, and its conditions are in the statements.
 */
export function createSqliteArtifactLibraryRepository(
  batch: SqliteBatch,
): ArtifactLibraryRepository {
  const findFolder = async (
    projectId: string,
    folderId: string,
  ): Promise<ArtifactFolder | null> => {
    const [rows] = await batch([statement(
      `SELECT ${folderColumns} FROM artifact_folders AS folder
       WHERE folder.project_id = ? AND folder.id = ?`,
      projectId,
      folderId,
    )]);
    return folderRowSchema.nullable().parse(rows?.[0] ?? null);
  };

  return {
    ...createSqliteAiConnectionRepository(batch),
    ...createSqliteAppearanceRepository(batch),
    ...createSqliteArtifactStatisticsRepository(batch),
    ...createSqliteArtifactTemplateRepository(batch),
    ...createSqlitePageReportRepository(batch),
    ...createSqliteDesignSystemRepository(batch),
    ...createSqliteGeneratorRepository(batch),

    createFolder: async ({author, folder, maximumFolders, nameKey}) => {
      const [, , rows] = await batch([
        statement(
          `INSERT INTO artifact_folders (id, project_id, name, name_key, created_at)
           SELECT ?, ?, ?, ?, ?
           WHERE (SELECT count(*) FROM artifact_folders WHERE project_id = ?) < ?
           ON CONFLICT (project_id, name_key) DO NOTHING`,
          folder.id,
          folder.projectId,
          folder.name,
          nameKey,
          folder.createdAt,
          folder.projectId,
          maximumFolders,
        ),
        statement(
          `${folderAction} folder.name, 'create', ?, ?, ?
           FROM artifact_folders AS folder WHERE folder.id = ?`,
          ...authorValues(author),
          folder.id,
        ),
        foldersWithIdOrName(folder.projectId, folder.id, nameKey),
      ]);
      return folderNameOutcome(
        folderRowSchema.array().parse(rows),
        folder.id,
        folder.name,
        "limit_reached",
      );
    },

    deleteFolder: async ({author, folderId, projectId}) => {
      const [, , deleted] = await batch([
        statement(
          `${folderAction} folder.name, 'delete', ?, ?, ?
           FROM artifact_folders AS folder
           WHERE folder.project_id = ? AND folder.id = ?`,
          ...authorValues(author),
          projectId,
          folderId,
        ),
        statement(
          `DELETE FROM artifact_folder_items WHERE folder_id IN (
             SELECT id FROM artifact_folders WHERE project_id = ? AND id = ?
           )`,
          projectId,
          folderId,
        ),
        statement(
          "DELETE FROM artifact_folders WHERE project_id = ? AND id = ? RETURNING id",
          projectId,
          folderId,
        ),
      ]);
      return deleted?.length === 1;
    },

    findFolder,

    findPlacement: async (artifactId, principalId) => {
      const [folders, pins] = await batch([
        statement(
          `SELECT ${folderColumns} FROM artifact_folder_items AS item
           JOIN artifact_folders AS folder ON folder.id = item.folder_id
           WHERE item.artifact_id = ?`,
          artifactId,
        ),
        statement(
          `SELECT EXISTS (
             SELECT 1 FROM artifact_pins WHERE principal_id = ? AND artifact_id = ?
           ) AS pinned`,
          principalId,
          artifactId,
        ),
      ]);
      return {
        folder: folderRowSchema.nullable().parse(folders?.[0] ?? null),
        pinned: pinnedRowSchema.parse(pins?.[0]).pinned,
      };
    },

    listFolders: async (projectId, restrictedScope) => {
      const [rows] = await batch([statement(
        `SELECT ${folderColumns}, (
           SELECT count(*) FROM artifact_folder_items AS item
           JOIN artifacts AS artifact ON artifact.id = item.artifact_id
           WHERE item.folder_id = folder.id AND ${readableArtifact}
         ) AS artifactCount
         FROM artifact_folders AS folder
         WHERE folder.project_id = ?
         ORDER BY folder.name_key`,
        ...readableArtifactParameters(restrictedScope),
        projectId,
      )]);
      return listedFolderRowSchema.array().parse(rows);
    },

    moveArtifact: async ({artifactId, author, folderId, projectId}) => {
      const [, , rows] = await batch([
        // A repeated call changes nothing, so it records no action.
        statement(
          `INSERT INTO actions (
             id, project_id, artifact_id, version_id, action, principal_id,
             authorized_by_principal_id, idempotency_key, created_at
           )
           SELECT lower(hex(randomblob(16))), project_id, id, current_version_id,
             ?, ?, ?, ? || ':' || lower(hex(randomblob(16))), ?
           FROM artifacts
           WHERE id = ? AND project_id = ? AND deleted_at IS NULL
             AND (SELECT folder_id FROM artifact_folder_items WHERE artifact_id = ?)
               IS NOT ?
             AND (? IS NULL OR EXISTS (
               SELECT 1 FROM artifact_folders WHERE project_id = ? AND id = ?
             ))`,
          artifactActionKinds.changeFolder,
          author.principalId,
          author.authorizedByPrincipalId,
          artifactActionKinds.changeFolder,
          author.changedAt,
          artifactId,
          projectId,
          artifactId,
          folderId,
          folderId,
          projectId,
          folderId,
        ),
        folderId === null
          ? statement(
            "DELETE FROM artifact_folder_items WHERE artifact_id = ?",
            artifactId,
          )
          : statement(
            `INSERT INTO artifact_folder_items (artifact_id, folder_id)
             SELECT artifact.id, folder.id
             FROM artifacts AS artifact
             JOIN artifact_folders AS folder
               ON folder.project_id = artifact.project_id
             WHERE artifact.id = ? AND artifact.project_id = ?
               AND artifact.deleted_at IS NULL AND folder.id = ?
             ON CONFLICT (artifact_id) DO UPDATE SET folder_id = excluded.folder_id`,
            artifactId,
            projectId,
            folderId,
          ),
        statement(
          `SELECT 1 AS moved
           WHERE (SELECT folder_id FROM artifact_folder_items WHERE artifact_id = ?)
             IS ?`,
          artifactId,
          folderId,
        ),
      ]);
      return rows?.length === 1;
    },

    renameArtifact: async ({artifactId, name, projectId, searchName}) => {
      await batch([statement(
        `UPDATE artifacts SET name = ?, search_name = ?
         WHERE id = ? AND project_id = ? AND deleted_at IS NULL`,
        name,
        searchName,
        artifactId,
        projectId,
      )]);
    },

    renameFolder: async ({author, folderId, name, nameKey, projectId}) => {
      const change = `folder.project_id = ? AND folder.id = ? AND folder.name <> ?
        AND NOT EXISTS (
          SELECT 1 FROM artifact_folders AS other
          WHERE other.project_id = folder.project_id AND other.name_key = ?
            AND other.id <> folder.id
        )`;
      const values = [projectId, folderId, name, nameKey] as const;
      const [, , rows] = await batch([
        statement(
          `${folderAction} ?, 'rename', ?, ?, ?
           FROM artifact_folders AS folder WHERE ${change}`,
          name,
          ...authorValues(author),
          ...values,
        ),
        statement(
          `UPDATE artifact_folders AS folder SET name = ?, name_key = ?
           WHERE ${change}`,
          name,
          nameKey,
          ...values,
        ),
        foldersWithIdOrName(projectId, folderId, nameKey),
      ]);
      return folderNameOutcome(
        folderRowSchema.array().parse(rows),
        folderId,
        name,
        "not_found",
      );
    },

    setIcon: async ({artifactId, icon, projectId}) => {
      await batch([statement(
        `UPDATE artifacts SET chosen_icon = ?
         WHERE id = ? AND project_id = ? AND deleted_at IS NULL`,
        chosenIconColumn(icon),
        artifactId,
        projectId,
      )]);
    },

    setPin: async ({
      artifactId,
      maximumPins,
      pinned,
      pinnedAt,
      principalId,
      projectId,
      restrictedScope,
    }) => {
      if (!pinned) {
        await batch([statement(
          "DELETE FROM artifact_pins WHERE principal_id = ? AND artifact_id = ?",
          principalId,
          artifactId,
        )]);
        return true;
      }
      const [, rows] = await batch([
        statement(
          `INSERT INTO artifact_pins (principal_id, artifact_id, pinned_at)
           SELECT ?, target.id, ? FROM artifacts AS target
           WHERE target.id = ? AND target.project_id = ? AND target.deleted_at IS NULL
             AND (
               SELECT count(*) FROM artifact_pins AS pin
               JOIN artifacts AS artifact ON artifact.id = pin.artifact_id
               WHERE pin.principal_id = ? AND ${readableArtifact}
             ) < ?
           ON CONFLICT (principal_id, artifact_id) DO NOTHING`,
          principalId,
          pinnedAt,
          artifactId,
          projectId,
          principalId,
          ...readableArtifactParameters(restrictedScope),
          maximumPins,
        ),
        statement(
          "SELECT 1 AS pinned FROM artifact_pins WHERE principal_id = ? AND artifact_id = ?",
          principalId,
          artifactId,
        ),
      ]);
      return rows?.length === 1;
    },
  };
}
