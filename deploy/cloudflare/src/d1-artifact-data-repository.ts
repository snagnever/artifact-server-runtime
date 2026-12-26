import type {DocumentAddress} from "../../../src/core/artifact-data.js";
import {artifactActionKinds} from "../../../src/core/model.js";
import type {
  ArtifactDataRepository,
  DeleteArtifactDocument,
  PutArtifactDocument,
} from "../../../src/core/ports.js";
import {
  acceptedVisitorRowSchema,
  artifactDocumentCountRowSchema,
  artifactDocumentPageRowSchema,
  artifactDocumentRowSchema,
  artifactDocumentUsageRowSchema,
  documentAddressValues,
  documentAreaColumns,
  documentConsentRowSchema,
  documentPageFromRows,
  documentRevisionRowSchema,
  quotaFailure,
  storedDocumentFromRow,
} from "../../../src/storage/artifact-document-row.js";

const documentColumns = `
  document.collection AS collection,
  document.document_id AS id,
  document.value_json AS valueJson,
  document.revision AS revision,
  document.author_principal_id AS authorPrincipalId,
  visitor.visitor_id AS author,
  document.last_writer_principal_id AS lastWriterPrincipalId,
  document.last_write_key AS lastWriteKey,
  document.last_write_digest AS lastWriteDigest,
  document.created_at AS createdAt,
  document.updated_at AS updatedAt`;

const documentTables = `
  artifact_documents AS document
  JOIN artifact_visitors AS visitor
    ON visitor.artifact_id = document.artifact_id
    AND visitor.principal_id = document.author_principal_id`;

const oneDocument = `artifact_id = ? AND scope = ? AND owner_principal_id = ?
  AND collection = ? AND document_id = ?`;

/**
 * True while nothing that the caller read has changed: the document has the
 * expected revision, or does not exist if that revision is null, the
 * declaration is the same, and the project accepts work.
 */
const nothingChanged = `
  (SELECT revision FROM artifact_documents WHERE ${oneDocument}) IS ?
  AND EXISTS (
    SELECT 1 FROM artifact_runtime AS runtime
    JOIN projects ON projects.id = runtime.project_id
    WHERE runtime.artifact_id = ? AND runtime.project_id = ?
      AND runtime.declaration_hash IS ? AND projects.archived_at IS NULL
  )`;

type ConditionalChange = Pick<
  DeleteArtifactDocument,
  "address" | "declarationHash" | "projectId"
> & {readonly expectedRevision: number | null};

/**
 * Store documents in one D1 database.
 *
 * D1 has no transaction that spans a read and a later write. Each change is one
 * atomic batch, and each of its statements repeats the condition of the change.
 * The last statement changes the revision, so either every statement applies or
 * none does.
 */
export function createD1ArtifactDataRepository(
  database: D1Database,
): ArtifactDataRepository {
  const insertStatements = (
    command: PutArtifactDocument,
  ): readonly D1PreparedStatement[] => {
    const {artifactId} = command.address.area;
    return [
      database.prepare(`
        INSERT INTO artifact_visitors (
          artifact_id, principal_id, visitor_id, created_at
        )
        SELECT ?, ?, ?, ? WHERE ${nothingChanged}
        ON CONFLICT (artifact_id, principal_id) DO NOTHING
      `).bind(
        artifactId,
        command.principalId,
        command.visitorId,
        command.writtenAt,
        ...conditionValues(command),
      ),
      database.prepare(`
        INSERT INTO artifact_documents (
          artifact_id, scope, owner_principal_id, collection, document_id,
          value_json, size_bytes, revision, author_principal_id,
          last_writer_principal_id, created_at, updated_at, last_write_key,
          last_write_digest
        )
        SELECT ?, ?, ?, ?, ?, ?, ?, last_revision, ?, ?, ?, ?, ?, ?
        FROM artifact_runtime
        WHERE artifact_id = ? AND ${nothingChanged}
      `).bind(
        ...documentAddressValues(command.address),
        command.valueJson,
        command.sizeBytes,
        command.principalId,
        command.principalId,
        command.writtenAt,
        command.writtenAt,
        command.writeKey?.idempotencyKey ?? null,
        command.writeKey?.inputDigest ?? null,
        artifactId,
        ...conditionValues(command),
      ),
    ];
  };

  const updateStatement = (command: PutArtifactDocument): D1PreparedStatement =>
    database.prepare(`
      UPDATE artifact_documents
      SET value_json = ?, size_bytes = ?, last_writer_principal_id = ?,
        updated_at = ?, last_write_key = ?, last_write_digest = ?, revision = (
          SELECT last_revision FROM artifact_runtime
          WHERE artifact_runtime.artifact_id = artifact_documents.artifact_id
        )
      WHERE ${oneDocument} AND ${nothingChanged}
    `).bind(
      command.valueJson,
      command.sizeBytes,
      command.principalId,
      command.writtenAt,
      command.writeKey?.idempotencyKey ?? null,
      command.writeKey?.inputDigest ?? null,
      ...documentAddressValues(command.address),
      ...conditionValues(command),
    );

  return {
    countDocuments: async (area) => {
      const {owner, scope} = documentAreaColumns(area);
      const {results} = await database.prepare(`
        SELECT collection, count(*) AS documentCount
        FROM artifact_documents
        WHERE artifact_id = ? AND scope = ? AND owner_principal_id = ?
        GROUP BY collection
        ORDER BY collection
      `).bind(area.artifactId, scope, owner).all();
      return artifactDocumentCountRowSchema.array().parse(results);
    },
    deleteDocument: async (command) => {
      const deletion = database.prepare(`
        DELETE FROM artifact_documents
        WHERE ${oneDocument} AND ${nothingChanged}
        RETURNING revision
      `).bind(
        ...documentAddressValues(command.address),
        ...conditionValues(command),
      );
      const results = await database.batch(command.action === null
        ? [deletion]
        : [deletionActionStatement(database, command, command.action), deletion]);
      return results.at(-1)?.results.length === 1;
    },
    findConsent: async (artifactId, principalId) =>
      documentConsentRowSchema.nullable().parse(
        await database.prepare(`
          SELECT consent_declaration_hash AS declarationHash,
            consent_email AS emailGranted, consent_granted AS granted,
            visitor_id AS visitorId
          FROM artifact_visitors
          WHERE artifact_id = ? AND principal_id = ?
            AND consent_declaration_hash IS NOT NULL
        `).bind(artifactId, principalId).first(),
      ),
    findDocument: async (address: DocumentAddress) => {
      const row = artifactDocumentRowSchema.nullable().parse(
        await database.prepare(`
          SELECT ${documentColumns}
          FROM ${documentTables}
          WHERE document.artifact_id = ? AND document.scope = ?
            AND document.owner_principal_id = ? AND document.collection = ?
            AND document.document_id = ?
        `).bind(...documentAddressValues(address)).first(),
      );
      return row === null ? null : storedDocumentFromRow(row);
    },
    findDocumentUsage: async (artifactId) =>
      artifactDocumentUsageRowSchema.nullable().parse(
        await database.prepare(`
          SELECT document_bytes AS documentBytes, document_count AS documentCount
          FROM artifact_runtime
          WHERE artifact_id = ?
        `).bind(artifactId).first(),
      ) ?? {documentBytes: 0, documentCount: 0},
    listAcceptedVisitors: async (artifactId, declarationHash) => {
      const {results} = await database.prepare(`
        SELECT principal_id AS principalId, visitor_id AS visitorId
        FROM artifact_visitors
        WHERE artifact_id = ? AND consent_declaration_hash = ?
          AND consent_granted = 1
      `).bind(artifactId, declarationHash).all();
      return acceptedVisitorRowSchema.array().parse(results);
    },
    listDocuments: async (query) => {
      const {owner, scope} = documentAreaColumns(query.area);
      // One extra row shows whether documents remain after the page.
      const {results} = await database.prepare(`
        WITH available AS (
          SELECT rowid AS document_row, document_id, size_bytes
          FROM artifact_documents
          WHERE artifact_id = ? AND scope = ? AND owner_principal_id = ?
            AND collection = ? AND document_id > ?
          ORDER BY document_id
          LIMIT ?
        ), measured AS (
          SELECT document_row,
            row_number() OVER (ORDER BY document_id) AS position,
            sum(size_bytes) OVER (ORDER BY document_id) AS running_bytes
          FROM available
        )
        SELECT ${documentColumns},
          (SELECT count(*) FROM available) AS availableRows
        FROM measured, ${documentTables}
        WHERE document.rowid = document_row AND (
          position = 1 OR (position <= ? AND running_bytes <= ?)
        )
        ORDER BY position
      `).bind(
        query.area.artifactId,
        scope,
        owner,
        query.collection,
        query.after ?? "",
        query.limit + 1,
        query.limit,
        query.maximumBytes,
      ).all();
      return documentPageFromRows(
        artifactDocumentPageRowSchema.array().parse(results),
      );
    },
    putDocument: async (command) => {
      const nextRevision = database.prepare(`
        UPDATE artifact_runtime
        SET last_revision = last_revision + 1,
          maximum_document_count = ?, maximum_document_bytes = ?
        WHERE artifact_id = ? AND ${nothingChanged}
        RETURNING last_revision AS revision
      `).bind(
        command.limits.artifactDocuments,
        command.limits.artifactBytes,
        command.address.area.artifactId,
        ...conditionValues(command),
      );
      try {
        const [next] = await database.batch([
          nextRevision,
          ...(command.expectedRevision === null
            ? insertStatements(command)
            : [updateStatement(command)]),
        ]);
        return documentRevisionRowSchema.nullable()
          .parse(next?.results[0] ?? null)?.revision ?? null;
      } catch (cause) {
        throw quotaFailure(cause, command.limits) ?? cause;
      }
    },
    recordConsent: async (command) => {
      const {results} = await database.prepare(`
        INSERT INTO artifact_visitors (
          artifact_id, principal_id, visitor_id, created_at,
          consent_declaration_hash, consent_granted, consent_email,
          consent_answered_at
        )
        SELECT artifact_id, ?, ?, ?, declaration_hash, ?, ?, ?
        FROM artifact_runtime
        WHERE artifact_id = ? AND declaration_hash = ?
        ON CONFLICT (artifact_id, principal_id) DO UPDATE SET
          consent_declaration_hash = excluded.consent_declaration_hash,
          consent_granted = excluded.consent_granted,
          consent_email = excluded.consent_email,
          consent_answered_at = excluded.consent_answered_at
        RETURNING principal_id
      `).bind(
        command.principalId,
        command.visitorId,
        command.answeredAt,
        command.granted ? 1 : 0,
        command.emailGranted ? 1 : 0,
        command.answeredAt,
        command.artifactId,
        command.declarationHash,
      ).all();
      return results.length === 1;
    },
  };
}

/** Record the deletion. Run it first, while the document still exists. */
function deletionActionStatement(
  database: D1Database,
  command: DeleteArtifactDocument,
  {authorizedByPrincipalId, principalId}:
    NonNullable<DeleteArtifactDocument["action"]>,
): D1PreparedStatement {
  const action = artifactActionKinds.deleteRuntimeDocument;
  return database.prepare(`
    INSERT INTO actions (
      id, project_id, artifact_id, version_id, action, principal_id,
      authorized_by_principal_id, idempotency_key, created_at
    )
    SELECT lower(hex(randomblob(16))), project_id, id, current_version_id,
      ?, ?, ?, ?, ?
    FROM artifacts
    WHERE id = ? AND ${nothingChanged}
  `).bind(
    action,
    principalId,
    authorizedByPrincipalId,
    `${action}:${command.expectedRevision}`,
    command.deletedAt,
    command.address.area.artifactId,
    ...conditionValues(command),
  );
}

function conditionValues(command: ConditionalChange) {
  return [
    ...documentAddressValues(command.address),
    command.expectedRevision,
    command.address.area.artifactId,
    command.projectId,
    command.declarationHash,
  ] as const;
}
