import type {ReserveUploadedFile} from "../core/ports.js";
import type {UploadedFilePosition} from "../core/uploaded-files.js";

/*
 * The statements for uploaded files that SQLite and Cloudflare D1 share. Each
 * comment gives the parameters in their order.
 */

const completeFile = `
  SELECT file.file_id AS id, file.name AS name, file.media_type AS mediaType,
    file.size_bytes AS size, file.sha256 AS sha256, file.created_at AS createdAt,
    file.author_principal_id AS authorPrincipalId, visitor.visitor_id AS author
  FROM artifact_files AS file
  JOIN artifact_visitors AS visitor
    ON visitor.artifact_id = file.artifact_id
    AND visitor.principal_id = file.author_principal_id
  WHERE file.artifact_id = ? AND file.upload_expires_at IS NULL`;

/** True while the project accepts work. Parameters: artifact, project, declaration hash. */
const uploadAllowed = `EXISTS (
  SELECT 1 FROM artifact_runtime AS runtime
  JOIN projects ON projects.id = runtime.project_id
  WHERE runtime.artifact_id = ? AND runtime.project_id = ?
    AND runtime.declaration_hash = ? AND projects.archived_at IS NULL
)`;

export const uploadedFileQueries = {
  /** Completion time, artifact, file. */
  complete: `UPDATE artifact_files
    SET created_at = ?, upload_expires_at = NULL, upload_grant_digest = NULL
    WHERE artifact_id = ? AND file_id = ? AND upload_expires_at IS NOT NULL
    RETURNING file_id`,
  /** Artifact, file. */
  delete: `DELETE FROM artifact_files WHERE artifact_id = ? AND file_id = ?
    RETURNING file_id`,
  /** Artifact, file. */
  find: `${completeFile} AND file.file_id = ?`,
  /** Artifact, file. */
  findReservation: `
    SELECT file.upload_expires_at AS expiresAt,
      file.upload_grant_digest AS grantDigest, file.media_type AS mediaType,
      projects.archived_at AS projectArchivedAt, file.sha256 AS sha256,
      file.size_bytes AS size
    FROM artifact_files AS file
    JOIN artifact_runtime AS runtime ON runtime.artifact_id = file.artifact_id
    JOIN projects ON projects.id = runtime.project_id
    WHERE file.artifact_id = ? AND file.file_id = ?
      AND file.upload_expires_at IS NOT NULL`,
  /** The values of the file, and then the parameters of `uploadAllowed`. */
  insert: `
    INSERT INTO artifact_files (
      artifact_id, file_id, name, media_type, size_bytes, sha256,
      author_principal_id, created_at, upload_expires_at, upload_grant_digest
    )
    SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ? WHERE ${uploadAllowed}
    RETURNING file_id`,
  /** Artifact, principal, visitor, time, and then the parameters of `uploadAllowed`. */
  insertVisitor: `
    INSERT INTO artifact_visitors (artifact_id, principal_id, visitor_id, created_at)
    SELECT ?, ?, ?, ? WHERE ${uploadAllowed}
    ON CONFLICT (artifact_id, principal_id) DO NOTHING`,
  /** Artifact, creation time, creation time, file, limit. */
  list: `${completeFile}
    AND (file.created_at < ? OR (file.created_at = ? AND file.file_id < ?))
    ORDER BY file.created_at DESC, file.file_id DESC
    LIMIT ?`,
  /** Artifact, current time. */
  removeExpired: `DELETE FROM artifact_files
    WHERE artifact_id = ? AND upload_expires_at <= ?`,
  /** Maximum number, maximum bytes, artifact, and then the parameters of `uploadAllowed`. */
  setLimits: `UPDATE artifact_runtime
    SET maximum_file_count = ?, maximum_file_bytes = ?
    WHERE artifact_id = ? AND ${uploadAllowed}`,
} as const;

/** The position before the newest file. Each stored time is an earlier text. */
const newestPosition: UploadedFilePosition = {createdAt: "~", id: ""};

/** The parameters of `list` after its artifact. */
export function listParameters(after: UploadedFilePosition | null, limit: number) {
  const {createdAt, id} = after ?? newestPosition;
  return [createdAt, createdAt, id, limit] as const;
}

/** The statements that reserve one file, in the order of their execution. */
export function reservationStatements(command: ReserveUploadedFile) {
  const {artifactId, createdAt, limits, principalId} = command;
  const allowed = [artifactId, command.projectId, command.declarationHash] as const;
  return [
    [uploadedFileQueries.removeExpired, [artifactId, createdAt]],
    [
      uploadedFileQueries.setLimits,
      [limits.files, limits.filesBytes, artifactId, ...allowed],
    ],
    [
      uploadedFileQueries.insertVisitor,
      [artifactId, principalId, command.visitorId, createdAt, ...allowed],
    ],
    [uploadedFileQueries.insert, [
      artifactId,
      command.fileId,
      command.name,
      command.mediaType,
      command.size,
      command.sha256,
      principalId,
      createdAt,
      command.expiresAt,
      command.grantDigest,
      ...allowed,
    ]],
  ] as const;
}
