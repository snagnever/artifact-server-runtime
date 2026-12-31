import {Effect} from "effect";
import {SqlClient} from "effect/unstable/sql/SqlClient";

import type {
  ArtifactFolder,
  ArtifactLibraryRepository,
  ArtifactPlacement,
  CreateFolder,
  DeleteFolder,
  FolderChangeAuthor,
  FolderNameOutcome,
  ListedFolder,
  MoveArtifact,
  RenameArtifact,
  RenameFolder,
  SetArtifactIcon,
  SetArtifactPin,
} from "../core/artifact-library.js";
import type {
  ArtifactStatistics,
  ArtifactViewer,
  ListedArtifactStatistics,
  RecordArtifactView,
  SetViewerActivity,
} from "../core/artifact-statistics.js";
import type {
  ListedTemplate,
  SetArtifactTemplate,
  TemplateOrigin,
} from "../core/artifact-template.js";
import {type ArtifactActionKind, artifactActionKinds} from "../core/model.js";
import type {AiConnection, RecordAiConnection} from "../core/ai-connections.js";
import type {ThemeMode} from "../core/app-theme-colors.js";
import type {
  AppLogo,
  ChosenAppearance,
  SetAppearance,
  SetAppearanceLogo,
} from "../core/appearance.js";
import type {DesignSystem, SetDesignSystem} from "../core/design-system.js";
import type {SavedGenerator, SaveGenerator} from "../core/generator.js";
import type {PageReport, SavePageReport} from "../core/page-report.js";
import type {RestrictedArtifactScope} from "../core/ports.js";
import {
  chosenIconColumn,
  folderNameOutcome,
  folderRowSchema,
  listedFolderRowSchema,
  pinnedRowSchema,
} from "./artifact-library-row.js";
import {
  listedTemplateRowSchema,
  templateOriginRowSchema,
  templateRowSchema,
} from "./artifact-template-row.js";
import {aiConnectionsFrom} from "./ai-connection-statements.js";
import {
  listedStatisticsFrom,
  statisticsFrom,
  viewerActivityFrom,
  viewerActivitySetting,
  viewerActivityValue,
  viewersFrom,
} from "./artifact-statistics-statements.js";
import {
  appearanceFrom,
  type AppearanceSetting,
  appearanceSettings,
  appearanceValueCharacters,
  changedLogo,
  changedSettings,
  logoFrom,
  logoSetting,
} from "./appearance-statements.js";
import {designSystemRowSchema} from "./design-system-statements.js";
import {pageReportFrom} from "./page-report-statements.js";
import type {PostgresDatabase} from "./postgres-database.js";
import {generatorFrom, generatorValues} from "./generator-statements.js";
import {inEnterableProjectFragment} from "./postgres-statement.js";
import {enterableProject, restrictedScopeParameters} from "./restricted-access-storage.js";

type FolderAction = "create" | "delete" | "rename";

// An artifact can get a new owner, so the owner is compared in each read.
const otherViewers = `artifact_viewers AS viewer
    WHERE viewer.installation_id = artifact.installation_id
      AND viewer.artifact_id = artifact.id
      AND viewer.principal_id IS DISTINCT FROM artifact.owner_principal_id`;
const statisticsColumns = `
  (SELECT coalesce(sum(viewer.views), 0) FROM ${otherViewers}) AS views,
  (SELECT count(*) FROM ${otherViewers}) AS people,
  (SELECT max(viewer.last_viewed_at) FROM ${otherViewers}) AS "lastViewedAt",
  (SELECT count(*) FROM artifact_origins AS origin
    JOIN artifacts AS copy ON copy.installation_id = origin.installation_id
      AND copy.id = origin.artifact_id
    WHERE origin.installation_id = artifact.installation_id
      AND origin.template_artifact_id = artifact.id AND copy.deleted_at IS NULL
      AND copy.owner_principal_id IS DISTINCT FROM artifact.owner_principal_id
  ) AS reuses,
  coalesce((SELECT opened.views FROM artifact_public_views AS opened
    WHERE opened.installation_id = artifact.installation_id
      AND opened.artifact_id = artifact.id), 0) AS "publicViews"`;

/**
 * Stores folders, pins, templates, page reports, design systems, generators, and
 * statistics in one trusted installation of a shared Postgres database.
 *
 * The changes to the folders of one project run one after another, and so do
 * the changes to the pins of one person. The limits then also hold for several
 * replicas.
 */
export class PostgresArtifactLibraryRepository
  implements ArtifactLibraryRepository {
  readonly #database: PostgresDatabase;
  readonly #installationId: string;

  constructor(database: PostgresDatabase, installationId: string) {
    this.#database = database;
    this.#installationId = installationId;
  }

  async createFolder(command: CreateFolder): Promise<FolderNameOutcome> {
    const {author, folder, maximumFolders, nameKey} = command;
    const installationId = this.#installationId;
    const candidates = await this.#database.run(Effect.gen({self: this}, function*() {
      const sql = yield* SqlClient;
      return yield* sql.withTransaction(Effect.gen({self: this}, function*() {
        yield* this.#lock("folders", folder.projectId);
        yield* sql`INSERT INTO artifact_folders (
            installation_id, project_id, id, name, name_key, created_at
          )
          SELECT ${installationId}::text, ${folder.projectId}::text,
            ${folder.id}::text, ${folder.name}::text, ${nameKey}::text,
            ${folder.createdAt}::text
          WHERE (
            SELECT count(*) FROM artifact_folders
            WHERE installation_id = ${installationId}
              AND project_id = ${folder.projectId}
          ) < ${maximumFolders}
          ON CONFLICT (installation_id, project_id, name_key) DO NOTHING`;
        yield* this.#recordFolderAction(folder.projectId, folder.id, "create", author);
        return yield* this.#foldersWithIdOrName(folder.projectId, folder.id, nameKey);
      }));
    }));
    return folderNameOutcome(
      folderRowSchema.array().parse(candidates),
      folder.id,
      folder.name,
      "limit_reached",
    );
  }

  async deleteFolder(command: DeleteFolder): Promise<boolean> {
    const {author, folderId, projectId} = command;
    const installationId = this.#installationId;
    return this.#database.run(Effect.gen({self: this}, function*() {
      const sql = yield* SqlClient;
      return yield* sql.withTransaction(Effect.gen({self: this}, function*() {
        yield* this.#lock("folders", projectId);
        yield* this.#recordFolderAction(projectId, folderId, "delete", author);
        yield* sql`DELETE FROM artifact_folder_items
          WHERE installation_id = ${installationId}
            AND project_id = ${projectId} AND folder_id = ${folderId}`;
        const deleted = yield* sql`DELETE FROM artifact_folders
          WHERE installation_id = ${installationId}
            AND project_id = ${projectId} AND id = ${folderId}
          RETURNING id`;
        return deleted.length === 1;
      }));
    }));
  }

  async findFolder(
    projectId: string,
    folderId: string,
  ): Promise<ArtifactFolder | null> {
    const rows = await this.#query(
      `SELECT id, project_id AS "projectId", name, created_at AS "createdAt"
       FROM artifact_folders
       WHERE installation_id = $1 AND project_id = $2 AND id = $3`,
      [this.#installationId, projectId, folderId],
    );
    return folderRowSchema.nullable().parse(rows[0] ?? null);
  }

  async findPlacement(
    artifactId: string,
    principalId: string,
  ): Promise<ArtifactPlacement> {
    const [folders, pins] = await Promise.all([
      this.#query(
        `SELECT folder.id, folder.project_id AS "projectId", folder.name,
          folder.created_at AS "createdAt"
         FROM artifact_folder_items AS item
         JOIN artifact_folders AS folder
           ON folder.installation_id = item.installation_id
           AND folder.project_id = item.project_id
           AND folder.id = item.folder_id
         WHERE item.installation_id = $1 AND item.artifact_id = $2`,
        [this.#installationId, artifactId],
      ),
      this.#query(
        `SELECT EXISTS (
           SELECT 1 FROM artifact_pins
           WHERE installation_id = $1 AND principal_id = $2 AND artifact_id = $3
         ) AS "pinned"`,
        [this.#installationId, principalId, artifactId],
      ),
    ]);
    return {
      folder: folderRowSchema.nullable().parse(folders[0] ?? null),
      pinned: pinnedRowSchema.parse(pins[0]).pinned,
    };
  }

  async listFolders(
    projectId: string,
    restrictedScope: RestrictedArtifactScope,
  ): Promise<readonly ListedFolder[]> {
    return listedFolderRowSchema.array().parse(await this.#query(
      `SELECT folder.id, folder.project_id AS "projectId", folder.name,
        folder.created_at AS "createdAt", (
          SELECT count(*) FROM artifact_folder_items AS item
          JOIN artifacts AS artifact
            ON artifact.installation_id = item.installation_id
            AND artifact.id = item.artifact_id
          WHERE item.installation_id = folder.installation_id
            AND item.folder_id = folder.id AND artifact.deleted_at IS NULL
            AND (NOT artifact.restricted OR $3::int = 1
              OR artifact.owner_principal_id = $4::text)
        ) AS "artifactCount"
       FROM artifact_folders AS folder
       WHERE folder.installation_id = $1 AND folder.project_id = $2
       ORDER BY folder.name_key COLLATE "C"`,
      [
        this.#installationId,
        projectId,
        ...restrictedScopeParameters(restrictedScope),
      ],
    ));
  }

  async moveArtifact(command: MoveArtifact): Promise<boolean> {
    const {artifactId, author, folderId, projectId} = command;
    const installationId = this.#installationId;
    return this.#database.run(Effect.gen({self: this}, function*() {
      const sql = yield* SqlClient;
      return yield* sql.withTransaction(Effect.gen({self: this}, function*() {
        yield* this.#lock("folders", projectId);
        if (!(yield* this.#lockArtifact(projectId, artifactId))) return false;
        if (folderId !== null) {
          const folders = yield* sql`SELECT 1 FROM artifact_folders
            WHERE installation_id = ${installationId}
              AND project_id = ${projectId} AND id = ${folderId}`;
          if (folders.length === 0) return false;
        }
        const changed = folderId === null
          ? yield* sql`DELETE FROM artifact_folder_items
              WHERE installation_id = ${installationId}
                AND artifact_id = ${artifactId}
              RETURNING artifact_id`
          : yield* sql`INSERT INTO artifact_folder_items AS item (
                installation_id, project_id, artifact_id, folder_id
              ) VALUES (${installationId}, ${projectId}, ${artifactId}, ${folderId})
              ON CONFLICT (installation_id, artifact_id)
                DO UPDATE SET folder_id = excluded.folder_id
                WHERE item.folder_id <> excluded.folder_id
              RETURNING artifact_id`;
        // A repeated call changes nothing, so it records no action.
        if (changed.length === 0) return true;
        yield* this.#recordArtifactAction(
          artifactId,
          artifactActionKinds.changeFolder,
          author,
        );
        return true;
      }));
    }));
  }

  async findOrigin(artifactId: string): Promise<TemplateOrigin | null> {
    const rows = await this.#query(
      `SELECT origin.template_artifact_id AS "artifactId",
        template.project_id AS "projectId",
        origin.template_version_id AS "versionId"
       FROM artifact_origins AS origin
       JOIN artifacts AS template
         ON template.installation_id = origin.installation_id
         AND template.id = origin.template_artifact_id
       WHERE origin.installation_id = $1 AND origin.artifact_id = $2`,
      [this.#installationId, artifactId],
    );
    return templateOriginRowSchema.nullable().parse(rows[0] ?? null);
  }

  async findTemplate(artifactId: string): Promise<string | null> {
    const rows = await this.#query(
      `SELECT description FROM artifact_templates
       WHERE installation_id = $1 AND artifact_id = $2`,
      [this.#installationId, artifactId],
    );
    return templateRowSchema.nullable().parse(rows[0] ?? null)?.description ?? null;
  }

  async listTemplates(
    projectId: string,
    restrictedScope: RestrictedArtifactScope,
  ): Promise<readonly ListedTemplate[]> {
    return listedTemplateRowSchema.array().parse(await this.#query(
      `SELECT artifact.id AS "artifactId", artifact.project_id AS "projectId",
        artifact.name, template.description,
        artifact.current_version_id AS "currentVersionId"
       FROM artifact_templates AS template
       JOIN artifacts AS artifact
         ON artifact.installation_id = template.installation_id
         AND artifact.id = template.artifact_id
       WHERE template.installation_id = $1 AND artifact.project_id = $2
         AND artifact.deleted_at IS NULL
         AND (NOT artifact.restricted OR $3::int = 1
           OR artifact.owner_principal_id = $4::text)
       ORDER BY artifact.search_name COLLATE "C", artifact.id COLLATE "C"`,
      [
        this.#installationId,
        projectId,
        ...restrictedScopeParameters(restrictedScope),
      ],
    ));
  }

  async setTemplate(command: SetArtifactTemplate): Promise<boolean> {
    const {artifactId, author, description, maximumTemplates, projectId} = command;
    const installationId = this.#installationId;
    return this.#database.run(Effect.gen({self: this}, function*() {
      const sql = yield* SqlClient;
      return yield* sql.withTransaction(Effect.gen({self: this}, function*() {
        yield* this.#lock("templates", projectId);
        if (!(yield* this.#lockArtifact(projectId, artifactId))) return false;
        const marks = yield* sql`SELECT template.artifact_id
          FROM artifact_templates AS template
          JOIN artifacts AS artifact
            ON artifact.installation_id = template.installation_id
            AND artifact.id = template.artifact_id
          WHERE template.installation_id = ${installationId}
            AND artifact.project_id = ${projectId}
            AND template.artifact_id <> ${artifactId}`;
        if (description !== null && marks.length >= maximumTemplates) return false;
        const changed = description === null
          ? yield* sql`DELETE FROM artifact_templates
              WHERE installation_id = ${installationId}
                AND artifact_id = ${artifactId}
              RETURNING artifact_id`
          : yield* sql`INSERT INTO artifact_templates AS template (
                installation_id, artifact_id, description, marked_at
              ) VALUES (
                ${installationId}, ${artifactId}, ${description}, ${author.changedAt}
              )
              ON CONFLICT (installation_id, artifact_id)
                DO UPDATE SET description = excluded.description
                WHERE template.description <> excluded.description
              RETURNING artifact_id`;
        if (changed.length === 1) {
          yield* this.#recordArtifactAction(
            artifactId,
            artifactActionKinds.changeTemplate,
            author,
          );
        }
        return true;
      }));
    }));
  }

  async findPageReport(artifactId: string): Promise<PageReport | null> {
    return pageReportFrom(await this.#query(
      `SELECT report.errors_json AS "errorsJson", report.opened_at AS "openedAt"
       FROM artifact_page_reports AS report
       JOIN artifacts AS artifact
         ON artifact.installation_id = report.installation_id
         AND artifact.id = report.artifact_id
         AND artifact.current_version_id = report.version_id
       WHERE report.installation_id = $1 AND report.artifact_id = $2`,
      [this.#installationId, artifactId],
    ));
  }

  async savePageReport(command: SavePageReport): Promise<boolean> {
    const {artifactId, errors, openedAt, projectId, versionId} = command;
    const saved = await this.#query(
      `INSERT INTO artifact_page_reports (
         installation_id, artifact_id, version_id, errors_json, opened_at
       )
       SELECT artifact.installation_id, artifact.id, artifact.current_version_id,
         $5::text, $6::text
       FROM artifacts AS artifact
       WHERE artifact.installation_id = $1 AND artifact.project_id = $2
         AND artifact.id = $3 AND artifact.current_version_id = $4
         AND artifact.deleted_at IS NULL
       FOR SHARE
       ON CONFLICT (installation_id, artifact_id) DO UPDATE SET
         version_id = excluded.version_id,
         errors_json = excluded.errors_json,
         opened_at = excluded.opened_at
       RETURNING artifact_id`,
      [
        this.#installationId,
        projectId,
        artifactId,
        versionId,
        JSON.stringify(errors),
        openedAt,
      ],
    );
    return saved.length === 1;
  }

  async findViewerActivity(): Promise<boolean> {
    return viewerActivityFrom(await this.#findSetting(viewerActivitySetting));
  }

  async listAiConnections(principalIds: readonly string[]): Promise<readonly AiConnection[]> {
    return aiConnectionsFrom(await this.#query(
      `SELECT app, min(first_connected_at) AS "firstConnectedAt",
         max(last_connected_at) AS "lastConnectedAt"
       FROM ai_connections
       WHERE installation_id = $1
         AND principal_id IN (${principalIds.map((_id, index) => `$${index + 2}`).join(", ")})
       GROUP BY app
       ORDER BY "lastConnectedAt" DESC, app`,
      [this.#installationId, ...principalIds],
    ));
  }

  async recordAiConnection(
    {app, connectedAt, maximumApps, principalId}: RecordAiConnection,
  ): Promise<void> {
    await this.#query(
      `INSERT INTO ai_connections AS connection (
         installation_id, principal_id, app, first_connected_at, last_connected_at
       )
       SELECT $1::text, $2::text, $3::text, $4::text, $4::text
       WHERE (
         SELECT count(*) FROM ai_connections
         WHERE installation_id = $1 AND principal_id = $2 AND app <> $3
       ) < $5::int
       ON CONFLICT (installation_id, principal_id, app) DO UPDATE SET
         last_connected_at = greatest(connection.last_connected_at, excluded.last_connected_at)`,
      [this.#installationId, principalId, app, connectedAt, maximumApps],
    );
  }

  async findAppearance(): Promise<ChosenAppearance> {
    return appearanceFrom(await this.#query(
      `SELECT name, substr(value, 1, ${appearanceValueCharacters}) AS value
         FROM installation_settings
        WHERE installation_id = $1
          AND name IN (${appearanceSettings.map((_name, index) => `$${index + 2}`).join(", ")})`,
      [this.#installationId, ...appearanceSettings],
    ));
  }

  async findAppearanceLogo(mode: ThemeMode): Promise<AppLogo | null> {
    return logoFrom(await this.#findSetting(logoSetting(mode)));
  }

  setAppearance(command: SetAppearance): Promise<void> {
    return this.#saveSettings(changedSettings(command), command);
  }

  setAppearanceLogo(command: SetAppearanceLogo): Promise<void> {
    return this.#saveSettings([changedLogo(command)], command);
  }

  #findSetting(name: string) {
    return this.#query(
      "SELECT value FROM installation_settings WHERE installation_id = $1 AND name = $2",
      [this.#installationId, name],
    );
  }

  /** Write the rows in one transaction. A null value removes its row. */
  async #saveSettings(
    settings: readonly AppearanceSetting[],
    {changedAt, principalId}: {
      readonly changedAt: string;
      readonly principalId: string;
    },
  ): Promise<void> {
    const installationId = this.#installationId;
    await this.#database.run(Effect.gen(function*() {
      const sql = yield* SqlClient;
      yield* sql.withTransaction(Effect.forEach(settings, ({name, value}) =>
        value === null
          ? sql`DELETE FROM installation_settings
              WHERE installation_id = ${installationId} AND name = ${name}`
          : sql`INSERT INTO installation_settings (
                installation_id, name, value, changed_at, changed_by_principal_id
              ) VALUES (
                ${installationId}, ${name}, ${value}, ${changedAt}, ${principalId}
              )
              ON CONFLICT (installation_id, name) DO UPDATE SET value = excluded.value,
                changed_at = excluded.changed_at,
                changed_by_principal_id = excluded.changed_by_principal_id`
      ));
    }));
  }

  async findStatistics(artifactId: string): Promise<ArtifactStatistics> {
    return statisticsFrom(await this.#query(
      `SELECT ${statisticsColumns} FROM artifacts AS artifact
       WHERE artifact.installation_id = $1 AND artifact.id = $2`,
      [this.#installationId, artifactId],
    ));
  }

  async listStatistics(
    restrictedScope: RestrictedArtifactScope,
    limit: number,
  ): Promise<readonly ListedArtifactStatistics[]> {
    return listedStatisticsFrom(await this.#query(
      `SELECT * FROM (
         SELECT artifact.id AS "artifactId", artifact.name,
           project.id AS "projectId", project.name AS "projectName",
           ${statisticsColumns}
         FROM artifacts AS artifact
         JOIN projects AS project
           ON project.installation_id = artifact.installation_id
           AND project.id = artifact.project_id
         WHERE artifact.installation_id = $1 AND artifact.deleted_at IS NULL
           AND (NOT artifact.restricted OR $2::int = 1
             OR artifact.owner_principal_id = $3::text)
           AND ${enterableProject("project", "$2::int", "$3::text")}
       ) AS used
       WHERE views > 0 OR "publicViews" > 0 OR reuses > 0
       ORDER BY views DESC, "publicViews" DESC, reuses DESC, "artifactId" COLLATE "C"
       LIMIT $4`,
      [this.#installationId, ...restrictedScopeParameters(restrictedScope), limit],
    ));
  }

  async listViewers(
    artifactId: string,
    limit: number,
  ): Promise<readonly ArtifactViewer[]> {
    return viewersFrom(await this.#query(
      `SELECT viewer.principal_id AS "principalId", viewer.views,
         viewer.last_viewed_at AS "lastViewedAt"
       FROM artifact_viewers AS viewer
       JOIN artifacts AS artifact
         ON artifact.installation_id = viewer.installation_id
         AND artifact.id = viewer.artifact_id
       WHERE viewer.installation_id = $1 AND viewer.artifact_id = $2
         AND viewer.principal_id IS DISTINCT FROM artifact.owner_principal_id
       ORDER BY viewer.last_viewed_at COLLATE "C" DESC, viewer.principal_id COLLATE "C"
       LIMIT $3`,
      [this.#installationId, artifactId, limit],
    ));
  }

  async recordPublicView(artifactId: string): Promise<void> {
    await this.#query(
      `INSERT INTO artifact_public_views AS opened (installation_id, artifact_id, views)
       SELECT artifact.installation_id, artifact.id, 1
       FROM artifacts AS artifact
       WHERE artifact.installation_id = $1 AND artifact.id = $2
         AND artifact.deleted_at IS NULL
       FOR SHARE
       ON CONFLICT (installation_id, artifact_id) DO UPDATE SET views = opened.views + 1`,
      [this.#installationId, artifactId],
    );
  }

  async recordView({artifactId, principalId, viewedAt}: RecordArtifactView): Promise<void> {
    await this.#query(
      `INSERT INTO artifact_viewers AS viewer (
         installation_id, artifact_id, principal_id, views, last_viewed_at
       )
       SELECT artifact.installation_id, artifact.id, $3::text, 1, $4::text
       FROM artifacts AS artifact
       WHERE artifact.installation_id = $1 AND artifact.id = $2
         AND artifact.deleted_at IS NULL
       FOR SHARE
       ON CONFLICT (installation_id, artifact_id, principal_id) DO UPDATE SET
         views = viewer.views + 1, last_viewed_at = excluded.last_viewed_at`,
      [this.#installationId, artifactId, principalId, viewedAt],
    );
  }

  async setViewerActivity(
    {changedAt, principalId, shown}: SetViewerActivity,
  ): Promise<void> {
    await this.#saveSettings(
      [{name: viewerActivitySetting, value: viewerActivityValue(shown)}],
      {changedAt, principalId},
    );
  }

  async deleteGenerators(projectId: string, artifactId: string): Promise<number> {
    const deleted = await this.#query(
      `DELETE FROM artifact_generators AS generator
       USING artifacts AS artifact
       WHERE generator.installation_id = $1 AND generator.artifact_id = $2
         AND artifact.installation_id = generator.installation_id
         AND artifact.id = generator.artifact_id
         AND artifact.project_id = $3 AND artifact.deleted_at IS NULL
       RETURNING generator.version_id`,
      [this.#installationId, artifactId, projectId],
    );
    return deleted.length;
  }

  async findGenerator(
    artifactId: string,
    versionId: string,
  ): Promise<SavedGenerator | null> {
    return generatorFrom(await this.#query(
      `SELECT generator.command, generator.entry_path AS "entryPath",
         generator.files_json AS "filesJson", generator.saved_at AS "savedAt",
         generator.warnings_json AS "warningsJson",
         saved.id AS "versionId", saved.number AS "versionNumber"
       FROM versions AS requested
       JOIN versions AS saved
         ON saved.installation_id = requested.installation_id
         AND saved.artifact_id = requested.artifact_id
         AND saved.number <= requested.number
       JOIN artifact_generators AS generator
         ON generator.installation_id = saved.installation_id
         AND generator.artifact_id = saved.artifact_id
         AND generator.version_id = saved.id
       WHERE requested.installation_id = $1 AND requested.artifact_id = $2
         AND requested.id = $3
       ORDER BY saved.number DESC
       LIMIT 1`,
      [this.#installationId, artifactId, versionId],
    ));
  }

  async saveGenerator(command: SaveGenerator): Promise<boolean> {
    const saved = await this.#query(
      `INSERT INTO artifact_generators (
         installation_id, artifact_id, version_id, entry_path, command,
         files_json, warnings_json, saved_at
       )
       SELECT artifact.installation_id, artifact.id, artifact.current_version_id,
         $5::text, $6::text, $7::text, $8::text, $9::text
       FROM artifacts AS artifact
       WHERE artifact.installation_id = $1 AND artifact.project_id = $2
         AND artifact.id = $3 AND artifact.current_version_id = $4
         AND artifact.deleted_at IS NULL
       FOR SHARE
       ON CONFLICT (installation_id, artifact_id, version_id) DO UPDATE SET
         entry_path = excluded.entry_path,
         command = excluded.command,
         files_json = excluded.files_json,
         warnings_json = excluded.warnings_json,
         saved_at = excluded.saved_at
       RETURNING artifact_id`,
      [
        this.#installationId,
        command.projectId,
        command.artifactId,
        command.versionId,
        ...generatorValues(command),
      ],
    );
    return saved.length === 1;
  }

  async listDesignSystems(
    restrictedScope: RestrictedArtifactScope,
    limit: number,
  ): Promise<readonly DesignSystem[]> {
    return designSystemRowSchema.array().parse(await this.#query(
      `SELECT artifact.id AS "artifactId", artifact.name,
        artifact.current_version_id AS "currentVersionId",
        version.description, version.entry_path AS "entryPath",
        project.id AS "projectId", project.name AS "projectName"
       FROM project_design_systems AS chosen
       JOIN projects AS project
         ON project.installation_id = chosen.installation_id
         AND project.id = chosen.project_id
       JOIN artifacts AS artifact
         ON artifact.installation_id = chosen.installation_id
         AND artifact.id = chosen.artifact_id
       JOIN versions AS version
         ON version.installation_id = artifact.installation_id
         AND version.id = artifact.current_version_id
       WHERE chosen.installation_id = $1 AND project.archived_at IS NULL
         AND artifact.deleted_at IS NULL
         AND (NOT artifact.restricted OR $2::int = 1
           OR artifact.owner_principal_id = $3::text)
         AND ${enterableProject("project", "$2::int", "$3::text")}
       ORDER BY project.name COLLATE "C", project.id COLLATE "C"
       LIMIT $4`,
      [this.#installationId, ...restrictedScopeParameters(restrictedScope), limit],
    ));
  }

  async setDesignSystem(command: SetDesignSystem): Promise<boolean> {
    const {artifactId, chosenAt, projectId} = command;
    if (artifactId === null) {
      await this.#query(
        `DELETE FROM project_design_systems
         WHERE installation_id = $1 AND project_id = $2`,
        [this.#installationId, projectId],
      );
      return true;
    }
    const saved = await this.#query(
      `INSERT INTO project_design_systems (
         installation_id, project_id, artifact_id, chosen_at
       )
       SELECT artifact.installation_id, artifact.project_id, artifact.id, $4::text
       FROM artifacts AS artifact
       WHERE artifact.installation_id = $1 AND artifact.project_id = $2
         AND artifact.id = $3 AND artifact.deleted_at IS NULL
       FOR SHARE
       ON CONFLICT (installation_id, project_id) DO UPDATE SET
         artifact_id = excluded.artifact_id,
         chosen_at = excluded.chosen_at
       RETURNING artifact_id`,
      [this.#installationId, projectId, artifactId, chosenAt],
    );
    return saved.length === 1;
  }

  async renameArtifact(
    {artifactId, name, projectId, searchName}: RenameArtifact,
  ): Promise<void> {
    await this.#query(
      `UPDATE artifacts SET name = $4, search_name = $5
       WHERE installation_id = $1 AND project_id = $2 AND id = $3
         AND deleted_at IS NULL`,
      [this.#installationId, projectId, artifactId, name, searchName],
    );
  }

  async renameFolder(command: RenameFolder): Promise<FolderNameOutcome> {
    const {author, folderId, name, nameKey, projectId} = command;
    const installationId = this.#installationId;
    const candidates = await this.#database.run(Effect.gen({self: this}, function*() {
      const sql = yield* SqlClient;
      return yield* sql.withTransaction(Effect.gen({self: this}, function*() {
        yield* this.#lock("folders", projectId);
        const renamed = yield* sql`UPDATE artifact_folders AS folder
          SET name = ${name}, name_key = ${nameKey}
          WHERE installation_id = ${installationId}
            AND project_id = ${projectId} AND id = ${folderId}
            AND name <> ${name} AND NOT EXISTS (
              SELECT 1 FROM artifact_folders AS other
              WHERE other.installation_id = folder.installation_id
                AND other.project_id = folder.project_id
                AND other.name_key = ${nameKey} AND other.id <> folder.id
            )
          RETURNING id`;
        if (renamed.length === 1) {
          yield* this.#recordFolderAction(projectId, folderId, "rename", author);
        }
        return yield* this.#foldersWithIdOrName(projectId, folderId, nameKey);
      }));
    }));
    return folderNameOutcome(
      folderRowSchema.array().parse(candidates),
      folderId,
      name,
      "not_found",
    );
  }

  async setIcon({artifactId, icon, projectId}: SetArtifactIcon): Promise<void> {
    await this.#query(
      `UPDATE artifacts SET chosen_icon = $4::text
       WHERE installation_id = $1 AND project_id = $2 AND id = $3
         AND deleted_at IS NULL`,
      [this.#installationId, projectId, artifactId, chosenIconColumn(icon)],
    );
  }

  async setPin(command: SetArtifactPin): Promise<boolean> {
    const {artifactId, maximumPins, pinnedAt, principalId, projectId} = command;
    const installationId = this.#installationId;
    if (!command.pinned) {
      await this.#query(
        `DELETE FROM artifact_pins
         WHERE installation_id = $1 AND principal_id = $2 AND artifact_id = $3`,
        [installationId, principalId, artifactId],
      );
      return true;
    }
    const [readsAll, ownerId] = restrictedScopeParameters(command.restrictedScope);
    return this.#database.run(Effect.gen({self: this}, function*() {
      const sql = yield* SqlClient;
      return yield* sql.withTransaction(Effect.gen({self: this}, function*() {
        yield* this.#lock("pins", principalId);
        if (!(yield* this.#lockArtifact(projectId, artifactId))) return false;
        yield* sql`INSERT INTO artifact_pins (
            installation_id, principal_id, artifact_id, pinned_at
          )
          SELECT ${installationId}::text, ${principalId}::text,
            ${artifactId}::text, ${pinnedAt}::text
          WHERE (
            SELECT count(*) FROM artifact_pins AS pin
            JOIN artifacts AS artifact
              ON artifact.installation_id = pin.installation_id
              AND artifact.id = pin.artifact_id
            WHERE pin.installation_id = ${installationId}
              AND pin.principal_id = ${principalId}
              AND artifact.deleted_at IS NULL
              AND (NOT artifact.restricted OR ${readsAll}::int = 1
                OR artifact.owner_principal_id = ${ownerId}::text)
              AND ${inEnterableProjectFragment(sql, "artifact", command.restrictedScope)}
          ) < ${maximumPins}
          ON CONFLICT (installation_id, principal_id, artifact_id) DO NOTHING`;
        const pins = yield* sql`SELECT 1 FROM artifact_pins
          WHERE installation_id = ${installationId}
            AND principal_id = ${principalId} AND artifact_id = ${artifactId}`;
        return pins.length === 1;
      }));
    }));
  }

  #foldersWithIdOrName(projectId: string, folderId: string, nameKey: string) {
    const installationId = this.#installationId;
    return Effect.gen(function*() {
      const sql = yield* SqlClient;
      return yield* sql.unsafe<object>(
        `SELECT id, project_id AS "projectId", name, created_at AS "createdAt"
         FROM artifact_folders
         WHERE installation_id = $1 AND project_id = $2
           AND (id = $3 OR name_key = $4)`,
        [installationId, projectId, folderId, nameKey],
      );
    });
  }

  /** Wait for the other changes with this key until the transaction ends. */
  #lock(kind: "folders" | "pins" | "templates", id: string) {
    const key = ["artifact-library", kind, this.#installationId, id].join(":");
    return Effect.gen(function*() {
      const sql = yield* SqlClient;
      yield* sql`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))`;
    });
  }

  /** Keep a live artifact until the transaction ends. False if it is deleted. */
  #lockArtifact(projectId: string, artifactId: string) {
    const installationId = this.#installationId;
    return Effect.gen(function*() {
      const sql = yield* SqlClient;
      const rows = yield* sql`SELECT 1 FROM artifacts
        WHERE installation_id = ${installationId}
          AND project_id = ${projectId} AND id = ${artifactId}
          AND deleted_at IS NULL
        FOR SHARE`;
      return rows.length === 1;
    });
  }

  /** Record a change that has no idempotency key of its own. */
  #recordArtifactAction(
    artifactId: string,
    action: ArtifactActionKind,
    author: FolderChangeAuthor,
  ) {
    const installationId = this.#installationId;
    return Effect.gen(function*() {
      const sql = yield* SqlClient;
      yield* sql`INSERT INTO actions (
          installation_id, project_id, id, artifact_id, version_id, action,
          principal_id, authorized_by_principal_id, idempotency_key, created_at
        )
        SELECT installation_id, project_id, gen_random_uuid()::text, id,
          current_version_id, ${action}, ${author.principalId},
          ${author.authorizedByPrincipalId},
          ${action} || ':' || gen_random_uuid()::text, ${author.changedAt}
        FROM artifacts
        WHERE installation_id = ${installationId} AND id = ${artifactId}`;
    });
  }

  /** Record the action with the name that the folder has now, if it exists. */
  #recordFolderAction(
    projectId: string,
    folderId: string,
    action: FolderAction,
    author: FolderChangeAuthor,
  ) {
    const installationId = this.#installationId;
    return Effect.gen(function*() {
      const sql = yield* SqlClient;
      yield* sql`INSERT INTO artifact_folder_actions (
          installation_id, id, project_id, folder_id, folder_name, action,
          principal_id, authorized_by_principal_id, created_at
        )
        SELECT installation_id, gen_random_uuid()::text, project_id, id, name,
          ${action}, ${author.principalId}, ${author.authorizedByPrincipalId},
          ${author.changedAt}
        FROM artifact_folders
        WHERE installation_id = ${installationId}
          AND project_id = ${projectId} AND id = ${folderId}`;
    });
  }

  #query(
    statement: string,
    parameters: readonly (number | string | null)[],
  ): Promise<readonly object[]> {
    return this.#database.run(Effect.gen(function*() {
      const sql = yield* SqlClient;
      return yield* sql.unsafe<object>(statement, parameters);
    }));
  }
}
