import {DatabaseSync} from "node:sqlite";

import {z} from "zod";

import type {
  DocumentAddress,
  DocumentArea,
  DocumentUsage,
  StoredDocument,
} from "../core/artifact-data.js";
import {artifactActionKinds} from "../core/model.js";
import type {
  ArtifactDataRepository,
  ArtifactDocumentCount,
  ArtifactDocumentPage,
  DeleteArtifactDocument,
  ListArtifactDocuments,
  PutArtifactDocument,
} from "../core/ports.js";
import {
  artifactDocumentCountRowSchema,
  artifactDocumentPageRowSchema,
  artifactDocumentRowSchema,
  artifactDocumentUsageRowSchema,
  documentAreaColumns,
  documentPageFromRows,
  quotaFailure,
  storedDocumentFromRow,
} from "./artifact-document-row.js";

const revisionRowSchema = z.object({revision: z.number().int().positive()});

const documentColumns = `
  document.collection AS collection,
  document.document_id AS id,
  document.value_json AS valueJson,
  document.revision AS revision,
  document.author_principal_id AS authorPrincipalId,
  visitor.visitor_id AS author,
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
 * Stores documents in the SQLite database of one installation.
 *
 * `SqliteArtifactRepository` creates the tables and deletes the documents of a
 * deleted artifact, so open it on the same path first.
 */
export class SqliteArtifactDataRepository implements ArtifactDataRepository {
  readonly #database: DatabaseSync;

  constructor(databasePath: string) {
    this.#database = new DatabaseSync(databasePath, {
      allowExtension: false,
      enableForeignKeyConstraints: true,
      timeout: 5_000,
    });
    this.#database.enableDefensive(true);
    this.#database.exec("PRAGMA synchronous = FULL;");
  }

  close(): void {
    this.#database.close();
  }

  async countDocuments(
    area: DocumentArea,
  ): Promise<readonly ArtifactDocumentCount[]> {
    const {owner, scope} = documentAreaColumns(area);
    return artifactDocumentCountRowSchema.array().parse(
      this.#database.prepare(`
        SELECT collection, count(*) AS documentCount
        FROM artifact_documents
        WHERE artifact_id = ? AND scope = ? AND owner_principal_id = ?
        GROUP BY collection
        ORDER BY collection
      `).all(area.artifactId, scope, owner),
    );
  }

  async deleteDocument(command: DeleteArtifactDocument): Promise<boolean> {
    const {area} = command.address;
    return this.#transaction(() => {
      const deleted = this.#database.prepare(`
        DELETE FROM artifact_documents
        WHERE ${oneDocument} AND revision = ? AND EXISTS (
          SELECT 1 FROM artifact_runtime AS runtime
          JOIN projects ON projects.id = runtime.project_id
          WHERE runtime.artifact_id = ? AND runtime.project_id = ?
            AND runtime.declaration_hash IS ? AND projects.archived_at IS NULL
        )
      `).run(
        ...addressValues(command.address),
        command.expectedRevision,
        area.artifactId,
        command.projectId,
        command.declarationHash,
      );
      if (deleted.changes !== 1) return false;
      if (command.action !== null) {
        this.#database.prepare(`
          INSERT INTO actions (
            id, project_id, artifact_id, version_id, action, principal_id,
            authorized_by_principal_id, idempotency_key, created_at
          )
          SELECT lower(hex(randomblob(16))), project_id, id, current_version_id,
            ?, ?, ?, ?, ?
          FROM artifacts
          WHERE id = ?
        `).run(
          artifactActionKinds.deleteRuntimeDocument,
          command.action.principalId,
          command.action.authorizedByPrincipalId,
          `${artifactActionKinds.deleteRuntimeDocument}:${command.expectedRevision}`,
          command.deletedAt,
          area.artifactId,
        );
      }
      return true;
    });
  }

  async findDocument(address: DocumentAddress): Promise<StoredDocument | null> {
    const row = artifactDocumentRowSchema.nullable().parse(
      this.#database.prepare(`
        SELECT ${documentColumns}
        FROM ${documentTables}
        WHERE document.artifact_id = ? AND document.scope = ?
          AND document.owner_principal_id = ? AND document.collection = ?
          AND document.document_id = ?
      `).get(...addressValues(address)) ?? null,
    );
    return row === null ? null : storedDocumentFromRow(row);
  }

  async findDocumentUsage(artifactId: string): Promise<DocumentUsage> {
    return artifactDocumentUsageRowSchema.nullable().parse(
      this.#database.prepare(`
        SELECT document_bytes AS documentBytes, document_count AS documentCount
        FROM artifact_runtime
        WHERE artifact_id = ?
      `).get(artifactId) ?? null,
    ) ?? {documentBytes: 0, documentCount: 0};
  }

  async listDocuments(query: ListArtifactDocuments): Promise<ArtifactDocumentPage> {
    const {owner, scope} = documentAreaColumns(query.area);
    // One extra row shows whether documents remain after the page.
    return documentPageFromRows(artifactDocumentPageRowSchema.array().parse(
      this.#database.prepare(`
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
      `).all(
        query.area.artifactId,
        scope,
        owner,
        query.collection,
        query.after ?? "",
        query.limit + 1,
        query.limit,
        query.maximumBytes,
      ),
    ));
  }

  async putDocument(command: PutArtifactDocument): Promise<number | null> {
    try {
      return this.#transaction(() => this.#put(command));
    } catch (cause) {
      throw quotaFailure(cause, command.limits) ?? cause;
    }
  }

  #put(command: PutArtifactDocument): number | null {
    const {artifactId} = command.address.area;
    const address = addressValues(command.address);
    const stored = revisionRowSchema.nullable().parse(
      this.#database.prepare(
        `SELECT revision FROM artifact_documents WHERE ${oneDocument}`,
      ).get(...address) ?? null,
    );
    if ((stored?.revision ?? null) !== command.expectedRevision) return null;
    const next = revisionRowSchema.nullable().parse(
      this.#database.prepare(`
        UPDATE artifact_runtime
        SET last_revision = last_revision + 1,
          maximum_document_count = ?, maximum_document_bytes = ?
        WHERE artifact_id = ? AND project_id = ? AND declaration_hash = ?
          AND EXISTS (
            SELECT 1 FROM projects
            WHERE projects.id = artifact_runtime.project_id
              AND projects.archived_at IS NULL
          )
        RETURNING last_revision AS revision
      `).get(
        command.limits.artifactDocuments,
        command.limits.artifactBytes,
        artifactId,
        command.projectId,
        command.declarationHash,
      ) ?? null,
    );
    if (next === null) return null;
    if (stored === null) {
      this.#database.prepare(`
        INSERT INTO artifact_visitors (
          artifact_id, principal_id, visitor_id, created_at
        ) VALUES (?, ?, ?, ?)
        ON CONFLICT (artifact_id, principal_id) DO NOTHING
      `).run(
        artifactId,
        command.principalId,
        command.visitorId,
        command.writtenAt,
      );
      this.#database.prepare(`
        INSERT INTO artifact_documents (
          artifact_id, scope, owner_principal_id, collection, document_id,
          value_json, size_bytes, revision, author_principal_id,
          last_writer_principal_id, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        ...address,
        command.valueJson,
        command.sizeBytes,
        next.revision,
        command.principalId,
        command.principalId,
        command.writtenAt,
        command.writtenAt,
      );
    } else {
      this.#database.prepare(`
        UPDATE artifact_documents
        SET value_json = ?, size_bytes = ?, revision = ?,
          last_writer_principal_id = ?, updated_at = ?
        WHERE ${oneDocument}
      `).run(
        command.valueJson,
        command.sizeBytes,
        next.revision,
        command.principalId,
        command.writtenAt,
        ...address,
      );
    }
    return next.revision;
  }

  #transaction<Result>(operation: () => Result): Result {
    this.#database.exec("BEGIN IMMEDIATE;");
    try {
      const result = operation();
      this.#database.exec("COMMIT;");
      return result;
    } catch (error) {
      this.#database.exec("ROLLBACK;");
      throw error;
    }
  }
}

function addressValues({area, collection, documentId}: DocumentAddress) {
  const {owner, scope} = documentAreaColumns(area);
  return [area.artifactId, scope, owner, collection, documentId] as const;
}
