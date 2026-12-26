import {DatabaseSync} from "node:sqlite";

import type {
  CollectionReference,
  DocumentAddress,
  DocumentArea,
  CollectionUsage,
  DocumentUsage,
  StoredDocument,
  VisitorConsent,
} from "../core/artifact-data.js";
import {artifactActionKinds} from "../core/model.js";
import type {
  AppliedDocumentBatch,
  ApplyDocumentBatch,
  AcceptedVisitor,
  ArtifactDataRepository,
  ArtifactDocumentCount,
  ArtifactDocumentPage,
  BatchDocumentWrite,
  CountDocumentWrites,
  DeleteArtifactDocument,
  DocumentQuotaLimits,
  DocumentWriteCount,
  ListArtifactDocuments,
  ListChangedCollections,
  PutArtifactDocument,
  RecordDocumentConsent,
} from "../core/ports.js";
import {
  acceptedVisitorRowSchema,
  artifactDocumentCountRowSchema,
  artifactDocumentPageRowSchema,
  artifactDocumentRowSchema,
  artifactDocumentUsageRowSchema,
  artifactLastRevisionRowSchema,
  changedCollectionRowSchema,
  documentAddressValues,
  documentAreaColumns,
  documentBatchFromRow,
  documentBatchRowSchema,
  documentConsentRowSchema,
  documentPageFromRows,
  documentRevisionRowSchema,
  collectionUsageRowSchema,
  documentWriteCountRowSchema,
  visitorIdRowSchema,
  installationBytesRowSchema,
  installationQuotaFailure,
  quotaFailure,
  storedDocumentFromRow,
} from "./artifact-document-row.js";
import {
  changedCollectionsStatement,
  countDocumentWritesStatement,
  findLastRevisionStatement,
} from "./artifact-document-schema.js";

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

  async applyDocumentBatch(command: ApplyDocumentBatch): Promise<number | null> {
    try {
      return this.#transaction(() => this.#applyBatch(command));
    } catch (cause) {
      throw quotaFailure(cause, command.limits) ?? cause;
    }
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

  async countDocumentWrites(
    {artifactId, minute, principalId, writes}: CountDocumentWrites,
  ): Promise<DocumentWriteCount | null> {
    return documentWriteCountRowSchema.nullable().parse(
      this.#database.prepare(countDocumentWritesStatement)
        .get(principalId, minute, writes, artifactId) ?? null,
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
        ...documentAddressValues(command.address),
        command.expectedRevision,
        area.artifactId,
        command.projectId,
        command.declarationHash,
      );
      if (deleted.changes !== 1) return false;
      if (command.action !== null) {
        this.#recordDeletion(area.artifactId, {
          ...command.action,
          deletedAt: command.deletedAt,
          revision: command.expectedRevision,
        });
      }
      return true;
    });
  }

  async findConsent(
    artifactId: string,
    principalId: string,
  ): Promise<VisitorConsent | null> {
    return documentConsentRowSchema.nullable().parse(
      this.#database.prepare(`
        SELECT consent_declaration_hash AS declarationHash,
          consent_email AS emailGranted, consent_granted AS granted,
          visitor_id AS visitorId
        FROM artifact_visitors
        WHERE artifact_id = ? AND principal_id = ?
          AND consent_declaration_hash IS NOT NULL
      `).get(artifactId, principalId) ?? null,
    );
  }

  async findDocument(address: DocumentAddress): Promise<StoredDocument | null> {
    const row = artifactDocumentRowSchema.nullable().parse(
      this.#database.prepare(`
        SELECT ${documentColumns}
        FROM ${documentTables}
        WHERE document.artifact_id = ? AND document.scope = ?
          AND document.owner_principal_id = ? AND document.collection = ?
          AND document.document_id = ?
      `).get(...documentAddressValues(address)) ?? null,
    );
    return row === null ? null : storedDocumentFromRow(row);
  }

  async findDocumentBatch(
    artifactId: string,
    principalId: string,
    idempotencyKey: string,
  ): Promise<AppliedDocumentBatch | null> {
    const row = documentBatchRowSchema.nullable().parse(
      this.#database.prepare(`
        SELECT applied_at AS appliedAt, existed_json AS existedJson,
          first_revision AS firstRevision, idempotency_key AS idempotencyKey,
          input_digest AS inputDigest
        FROM artifact_document_batches
        WHERE artifact_id = ? AND principal_id = ? AND idempotency_key = ?
      `).get(artifactId, principalId, idempotencyKey) ?? null,
    );
    return row === null ? null : documentBatchFromRow(row);
  }

  async findDocuments(
    addresses: readonly DocumentAddress[],
  ): Promise<readonly (StoredDocument | null)[]> {
    return Promise.all(addresses.map((address) => this.findDocument(address)));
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

  async findVisitorId(
    artifactId: string,
    principalId: string,
  ): Promise<string | null> {
    return visitorIdRowSchema.nullable().parse(
      this.#database.prepare(`
        SELECT visitor_id AS visitorId
        FROM artifact_visitors
        WHERE artifact_id = ? AND principal_id = ?
      `).get(artifactId, principalId) ?? null,
    )?.visitorId ?? null;
  }

  async measureCollections(artifactId: string): Promise<readonly CollectionUsage[]> {
    return collectionUsageRowSchema.array().parse(
      this.#database.prepare(`
        SELECT scope, collection, count(*) AS documentCount,
          sum(size_bytes) AS documentBytes
        FROM artifact_documents
        WHERE artifact_id = ?
        GROUP BY scope, collection
      `).all(artifactId),
    );
  }

  async findInstallationBytes(): Promise<number> {
    return this.#installationBytes();
  }

  async findLastRevision(artifactId: string): Promise<number | null> {
    return artifactLastRevisionRowSchema.nullable().parse(
      this.#database.prepare(findLastRevisionStatement).get(artifactId) ?? null,
    )?.lastRevision ?? null;
  }

  async listChangedCollections(
    {after, artifactId, personalOwnerId}: ListChangedCollections,
  ): Promise<readonly CollectionReference[]> {
    return changedCollectionRowSchema.array().parse(
      this.#database.prepare(changedCollectionsStatement)
        .all(artifactId, after, personalOwnerId ?? ""),
    );
  }

  async listAcceptedVisitors(
    artifactId: string,
    declarationHash: string,
  ): Promise<readonly AcceptedVisitor[]> {
    return acceptedVisitorRowSchema.array().parse(
      this.#database.prepare(`
        SELECT principal_id AS principalId, visitor_id AS visitorId
        FROM artifact_visitors
        WHERE artifact_id = ? AND consent_declaration_hash = ?
          AND consent_granted = 1
      `).all(artifactId, declarationHash),
    );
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

  async recordConsent(command: RecordDocumentConsent): Promise<boolean> {
    const recorded = this.#database.prepare(`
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
    `).run(
      command.principalId,
      command.visitorId,
      command.answeredAt,
      command.granted ? 1 : 0,
      command.emailGranted ? 1 : 0,
      command.answeredAt,
      command.artifactId,
      command.declarationHash,
    );
    return recorded.changes === 1;
  }

  #put(command: PutArtifactDocument): number | null {
    const {artifactId} = command.address.area;
    if (
      this.#revisionOf(command.address) !== command.expectedRevision ||
      !this.#acceptsChange(artifactId, command)
    ) {
      return null;
    }
    const revision = this.#takeRevisions(artifactId, command.limits, 1);
    this.#store(command, {
      principalId: command.principalId,
      revision,
      visitorId: command.visitorId,
      writeKey: command.writeKey,
      writtenAt: command.writtenAt,
    });
    this.#requireInstallationSpace(command.limits);
    return revision;
  }

  /** Check every condition before the first change, because null commits. */
  #applyBatch(command: ApplyDocumentBatch): number | null {
    const {appliedAt, artifactId, principalId, receipt} = command;
    this.#database.prepare(`
      DELETE FROM artifact_document_batches
      WHERE artifact_id = ? AND applied_at < ?
    `).run(artifactId, command.expireReceiptsBefore);
    const used = this.#database.prepare(`
      SELECT 1 FROM artifact_document_batches
      WHERE artifact_id = ? AND principal_id = ? AND idempotency_key = ?
    `).get(artifactId, principalId, receipt.idempotencyKey);
    if (
      used !== undefined || !this.#acceptsChange(artifactId, command) ||
      [...command.deletions, ...command.writes].some(
        ({address, expectedRevision}) =>
          this.#revisionOf(address) !== expectedRevision,
      )
    ) {
      return null;
    }
    for (const {address, expectedRevision, recordsAction} of command.deletions) {
      this.#database.prepare(
        `DELETE FROM artifact_documents WHERE ${oneDocument}`,
      ).run(...documentAddressValues(address));
      if (recordsAction) {
        this.#recordDeletion(artifactId, {
          authorizedByPrincipalId: command.authorizedByPrincipalId,
          deletedAt: appliedAt,
          principalId,
          revision: expectedRevision,
        });
      }
    }
    const firstRevision = command.writes.length === 0
      ? this.#lastRevision(artifactId) + 1
      : this.#takeRevisions(artifactId, command.limits, command.writes.length);
    for (const write of command.writes) {
      this.#store(write, {
        principalId,
        revision: firstRevision + write.revisionOffset,
        visitorId: command.visitorId,
        writeKey: null,
        writtenAt: appliedAt,
      });
    }
    if (command.writes.length > 0) this.#requireInstallationSpace(command.limits);
    this.#database.prepare(`
      INSERT INTO artifact_document_batches (
        artifact_id, principal_id, idempotency_key, input_digest,
        first_revision, existed_json, applied_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(
      artifactId,
      principalId,
      receipt.idempotencyKey,
      receipt.inputDigest,
      firstRevision,
      JSON.stringify(receipt.existed),
      appliedAt,
    );
    return firstRevision;
  }

  /** True while the declaration is the same and the project accepts work. */
  #acceptsChange(
    artifactId: string,
    {declarationHash, projectId}:
      Pick<ApplyDocumentBatch, "declarationHash" | "projectId">,
  ): boolean {
    return this.#database.prepare(`
      SELECT 1 FROM artifact_runtime AS runtime
      JOIN projects ON projects.id = runtime.project_id
      WHERE runtime.artifact_id = ? AND runtime.project_id = ?
        AND runtime.declaration_hash IS ? AND projects.archived_at IS NULL
    `).get(artifactId, projectId, declarationHash) !== undefined;
  }

  #revisionOf(address: DocumentAddress): number | null {
    return documentRevisionRowSchema.nullable().parse(
      this.#database.prepare(
        `SELECT revision FROM artifact_documents WHERE ${oneDocument}`,
      ).get(...documentAddressValues(address)) ?? null,
    )?.revision ?? null;
  }

  #installationBytes(): number {
    return installationBytesRowSchema.parse(
      this.#database.prepare(`
        SELECT COALESCE(sum(document_bytes), 0) AS installationBytes
        FROM artifact_runtime
      `).get(),
    ).installationBytes;
  }

  /** Fail after the change, so the transaction ends without it. */
  #requireInstallationSpace(limits: DocumentQuotaLimits): void {
    if (this.#installationBytes() > limits.installationBytes) {
      throw installationQuotaFailure(limits);
    }
  }

  #lastRevision(artifactId: string): number {
    return artifactLastRevisionRowSchema.parse(
      this.#database.prepare(findLastRevisionStatement).get(artifactId),
    ).lastRevision;
  }

  /** Apply the limits, take new revisions, and return the first one. */
  #takeRevisions(
    artifactId: string,
    limits: PutArtifactDocument["limits"],
    count: number,
  ): number {
    this.#database.prepare(`
      UPDATE artifact_runtime
      SET last_revision = last_revision + ?,
        maximum_document_count = ?, maximum_document_bytes = ?
      WHERE artifact_id = ?
    `).run(count, limits.artifactDocuments, limits.artifactBytes, artifactId);
    return this.#lastRevision(artifactId) - count + 1;
  }

  #store(
    {address, expectedRevision, sizeBytes, valueJson}:
      Pick<BatchDocumentWrite, "address" | "expectedRevision" | "sizeBytes" | "valueJson">,
    {principalId, revision, visitorId, writeKey, writtenAt}:
      & Pick<PutArtifactDocument, "principalId" | "visitorId" | "writeKey" | "writtenAt">
      & {readonly revision: number},
  ): void {
    const lastWrite = [
      writeKey?.idempotencyKey ?? null,
      writeKey?.inputDigest ?? null,
    ] as const;
    if (expectedRevision !== null) {
      this.#database.prepare(`
        UPDATE artifact_documents
        SET value_json = ?, size_bytes = ?, revision = ?,
          last_writer_principal_id = ?, updated_at = ?, last_write_key = ?,
          last_write_digest = ?
        WHERE ${oneDocument}
      `).run(
        valueJson,
        sizeBytes,
        revision,
        principalId,
        writtenAt,
        ...lastWrite,
        ...documentAddressValues(address),
      );
      return;
    }
    this.#database.prepare(`
      INSERT INTO artifact_visitors (
        artifact_id, principal_id, visitor_id, created_at
      ) VALUES (?, ?, ?, ?)
      ON CONFLICT (artifact_id, principal_id) DO NOTHING
    `).run(address.area.artifactId, principalId, visitorId, writtenAt);
    this.#database.prepare(`
      INSERT INTO artifact_documents (
        artifact_id, scope, owner_principal_id, collection, document_id,
        value_json, size_bytes, revision, author_principal_id,
        last_writer_principal_id, created_at, updated_at, last_write_key,
        last_write_digest
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      ...documentAddressValues(address),
      valueJson,
      sizeBytes,
      revision,
      principalId,
      principalId,
      writtenAt,
      writtenAt,
      ...lastWrite,
    );
  }

  /** Record that a principal deleted the document of another person. */
  #recordDeletion(
    artifactId: string,
    {authorizedByPrincipalId, deletedAt, principalId, revision}: {
      readonly authorizedByPrincipalId: string | null;
      readonly deletedAt: string;
      readonly principalId: string;
      readonly revision: number;
    },
  ): void {
    const action = artifactActionKinds.deleteRuntimeDocument;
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
      action,
      principalId,
      authorizedByPrincipalId,
      `${action}:${revision}`,
      deletedAt,
      artifactId,
    );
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
