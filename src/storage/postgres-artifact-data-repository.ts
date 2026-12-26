import {Effect} from "effect";
import {SqlClient} from "effect/unstable/sql/SqlClient";
import {z} from "zod";

import type {
  CollectionReference,
  DocumentAddress,
  DocumentArea,
  CollectionUsage,
  DocumentUsage,
  StoredDocument,
  VisitorConsent,
} from "../core/artifact-data.js";
import {keptEmptyCollectionRevisions} from "../core/artifact-data.js";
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
import type {PostgresDatabase} from "./postgres-database.js";

const documentColumns = `
  document.collection AS "collection",
  document.document_id AS "id",
  document.value_json AS "valueJson",
  document.revision AS "revision",
  document.author_principal_id AS "authorPrincipalId",
  visitor.visitor_id AS "author",
  document.last_writer_principal_id AS "lastWriterPrincipalId",
  document.last_write_key AS "lastWriteKey",
  document.last_write_digest AS "lastWriteDigest",
  document.created_at AS "createdAt",
  document.updated_at AS "updatedAt"`;

const authorOfDocument = `
  JOIN artifact_visitors AS visitor
    ON visitor.installation_id = document.installation_id
    AND visitor.artifact_id = document.artifact_id
    AND visitor.principal_id = document.author_principal_id`;

const oneDocument = `installation_id = $1 AND artifact_id = $2 AND scope = $3
  AND owner_principal_id = $4 AND collection = $5 AND document_id = $6`;

const documentUseRowSchema = documentRevisionRowSchema.extend({
  sizeBytes: z.coerce.number().int().positive(),
});

const requestedDocumentRowSchema = artifactDocumentRowSchema.extend({
  position: z.number().int().nonnegative(),
});

/** What a change adds to the counters of its artifact. */
interface DocumentUsageChange {
  readonly bytes: number;
  readonly documents: number;
  readonly revisions: number;
}

/**
 * Stores documents in one trusted installation of a shared Postgres database.
 *
 * Every change locks the `artifact_runtime` row of its artifact first. The
 * changes of several replicas to one artifact therefore run one after another,
 * and each one reads the revision and the counters that the previous one wrote.
 */
export class PostgresArtifactDataRepository implements ArtifactDataRepository {
  readonly #database: PostgresDatabase;
  readonly #installationId: string;

  constructor(database: PostgresDatabase, installationId: string) {
    this.#database = database;
    this.#installationId = installationId;
  }

  async countDocuments(
    area: DocumentArea,
  ): Promise<readonly ArtifactDocumentCount[]> {
    const {owner, scope} = documentAreaColumns(area);
    return artifactDocumentCountRowSchema.array().parse(await this.#query(
      `SELECT collection AS "collection", count(*) AS "documentCount"
       FROM artifact_documents
       WHERE installation_id = $1 AND artifact_id = $2 AND scope = $3
         AND owner_principal_id = $4
       GROUP BY collection
       ORDER BY collection`,
      [this.#installationId, area.artifactId, scope, owner],
    ));
  }

  async countDocumentWrites(
    {artifactId, minute, principalId, writes}: CountDocumentWrites,
  ): Promise<DocumentWriteCount | null> {
    const rows = await this.#query(
      // The lock waits for a deletion of the artifact in progress, and then no
      // row remains to count for.
      `WITH runtime AS (
         SELECT installation_id, artifact_id FROM artifact_runtime
         WHERE installation_id = $1 AND artifact_id = $2
         FOR KEY SHARE
       )
       INSERT INTO artifact_document_write_counts AS counted (
         installation_id, artifact_id, principal_id, minute, write_count
       )
       SELECT installation_id, artifact_id, $3, $4, $5 FROM runtime
       ON CONFLICT (installation_id, artifact_id, principal_id) DO UPDATE SET
         minute = CASE WHEN counted.minute = excluded.minute + 1
           THEN counted.minute ELSE excluded.minute END,
         write_count = excluded.write_count + CASE
           WHEN counted.minute IN (excluded.minute, excluded.minute + 1)
           THEN counted.write_count ELSE 0 END
       RETURNING minute AS "minute", write_count AS "writes"`,
      [this.#installationId, artifactId, principalId, minute, writes],
    );
    return documentWriteCountRowSchema.nullable().parse(rows[0] ?? null);
  }

  async findVisitorId(
    artifactId: string,
    principalId: string,
  ): Promise<string | null> {
    const rows = await this.#query(
      `SELECT visitor_id AS "visitorId"
       FROM artifact_visitors
       WHERE installation_id = $1 AND artifact_id = $2 AND principal_id = $3`,
      [this.#installationId, artifactId, principalId],
    );
    return visitorIdRowSchema.nullable().parse(rows[0] ?? null)?.visitorId ?? null;
  }

  async measureCollections(artifactId: string): Promise<readonly CollectionUsage[]> {
    return collectionUsageRowSchema.array().parse(await this.#query(
      `SELECT scope AS "scope", collection AS "collection",
        count(*) AS "documentCount", sum(size_bytes) AS "documentBytes"
       FROM artifact_documents
       WHERE installation_id = $1 AND artifact_id = $2
       GROUP BY scope, collection`,
      [this.#installationId, artifactId],
    ));
  }

  async findInstallationBytes(): Promise<number> {
    return this.#database.run(this.#installationBytes());
  }

  async findLastRevision(artifactId: string): Promise<number | null> {
    const rows = await this.#query(
      `SELECT last_revision AS "lastRevision" FROM artifact_runtime
       WHERE installation_id = $1 AND artifact_id = $2`,
      [this.#installationId, artifactId],
    );
    return artifactLastRevisionRowSchema.nullable().parse(rows[0] ?? null)
      ?.lastRevision ?? null;
  }

  async listChangedCollections(
    {after, artifactId, personalOwnerId}: ListChangedCollections,
  ): Promise<readonly CollectionReference[]> {
    return changedCollectionRowSchema.array().parse(await this.#query(
      `SELECT scope AS "scope", collection AS "collection"
       FROM artifact_collection_revisions
       WHERE installation_id = $1 AND artifact_id = $2 AND revision > $3
         AND owner_principal_id IN ('', $4)
       ORDER BY scope, collection`,
      [this.#installationId, artifactId, after, personalOwnerId ?? ""],
    ));
  }

  async applyDocumentBatch(command: ApplyDocumentBatch): Promise<number | null> {
    try {
      return await this.#database.run(this.#applyBatch(command));
    } catch (cause) {
      throw quotaFailure(cause, command.limits) ?? cause;
    }
  }

  async deleteDocument(command: DeleteArtifactDocument): Promise<boolean> {
    const address = this.#addressValues(command.address);
    const {artifactId} = command.address.area;
    return this.#database.run(Effect.gen({self: this}, function*() {
      const sql = yield* SqlClient;
      return yield* sql.withTransaction(Effect.gen({self: this}, function*() {
        if (command.action !== null) {
          yield* this.#lockArtifact(artifactId);
        }
        const allowed = yield* this.#lockRuntime(
          command.projectId,
          artifactId,
          command.declarationHash,
        );
        if (!allowed) return false;
        const deleted = yield* sql.unsafe<object>(
          `DELETE FROM artifact_documents
           WHERE ${oneDocument} AND revision = $7
           RETURNING revision AS "revision", size_bytes AS "sizeBytes"`,
          [...address, command.expectedRevision],
        );
        const document = documentUseRowSchema.nullable().parse(deleted[0] ?? null);
        if (document === null) return false;
        const revision = yield* this.#takeRevisions(artifactId, null, {
          bytes: -document.sizeBytes,
          documents: -1,
          revisions: 1,
        });
        yield* this.#storeCollectionRevision(command.address, revision);
        yield* this.#forgetEmptyCollections(artifactId);
        if (command.action !== null) {
          yield* this.#recordDeletion(artifactId, {
            ...command.action,
            deletedAt: command.deletedAt,
          });
        }
        return true;
      }));
    }));
  }

  async findConsent(
    artifactId: string,
    principalId: string,
  ): Promise<VisitorConsent | null> {
    const rows = await this.#query(
      `SELECT consent_declaration_hash AS "declarationHash",
        consent_email AS "emailGranted", consent_granted AS "granted",
        visitor_id AS "visitorId"
       FROM artifact_visitors
       WHERE installation_id = $1 AND artifact_id = $2 AND principal_id = $3
         AND consent_declaration_hash IS NOT NULL`,
      [this.#installationId, artifactId, principalId],
    );
    return documentConsentRowSchema.nullable().parse(rows[0] ?? null);
  }

  async findDocument(address: DocumentAddress): Promise<StoredDocument | null> {
    const rows = await this.#query(
      `SELECT ${documentColumns}
       FROM artifact_documents AS document ${authorOfDocument}
       WHERE document.installation_id = $1 AND document.artifact_id = $2
         AND document.scope = $3 AND document.owner_principal_id = $4
         AND document.collection = $5 AND document.document_id = $6`,
      this.#addressValues(address),
    );
    const row = artifactDocumentRowSchema.nullable().parse(rows[0] ?? null);
    return row === null ? null : storedDocumentFromRow(row);
  }

  async findDocumentBatch(
    artifactId: string,
    principalId: string,
    idempotencyKey: string,
  ): Promise<AppliedDocumentBatch | null> {
    const rows = await this.#query(
      `SELECT applied_at AS "appliedAt", existed_json AS "existedJson",
        first_revision AS "firstRevision", idempotency_key AS "idempotencyKey",
        input_digest AS "inputDigest"
       FROM artifact_document_batches
       WHERE installation_id = $1 AND artifact_id = $2 AND principal_id = $3
         AND idempotency_key = $4`,
      [this.#installationId, artifactId, principalId, idempotencyKey],
    );
    const row = documentBatchRowSchema.nullable().parse(rows[0] ?? null);
    return row === null ? null : documentBatchFromRow(row);
  }

  async findDocuments(
    addresses: readonly DocumentAddress[],
  ): Promise<readonly (StoredDocument | null)[]> {
    const requested = addresses.map((address, position) => {
      const [artifactId, scope, owner, collection, documentId] =
        documentAddressValues(address);
      return {artifactId, collection, documentId, owner, position, scope};
    });
    const rows = requestedDocumentRowSchema.array().parse(await this.#query(
      `SELECT requested."position" AS "position", ${documentColumns}
       FROM json_to_recordset($2::json) AS requested(
         "artifactId" TEXT, "collection" TEXT, "documentId" TEXT, "owner" TEXT,
         "position" INTEGER, "scope" TEXT
       )
       JOIN artifact_documents AS document
         ON document.installation_id = $1
         AND document.artifact_id = requested."artifactId"
         AND document.scope = requested."scope"
         AND document.owner_principal_id = requested."owner"
         AND document.collection = requested."collection"
         AND document.document_id = requested."documentId"
       ${authorOfDocument}`,
      [this.#installationId, JSON.stringify(requested)],
    ));
    const found = new Map(rows.map(({position, ...row}) =>
      [position, storedDocumentFromRow(row)]
    ));
    return addresses.map((_address, position) => found.get(position) ?? null);
  }

  async findDocumentUsage(artifactId: string): Promise<DocumentUsage> {
    const rows = await this.#query(
      `SELECT document_bytes AS "documentBytes",
        document_count AS "documentCount"
       FROM artifact_runtime
       WHERE installation_id = $1 AND artifact_id = $2`,
      [this.#installationId, artifactId],
    );
    return artifactDocumentUsageRowSchema.nullable().parse(rows[0] ?? null) ??
      {documentBytes: 0, documentCount: 0};
  }

  async listAcceptedVisitors(
    artifactId: string,
    declarationHash: string,
  ): Promise<readonly AcceptedVisitor[]> {
    return acceptedVisitorRowSchema.array().parse(await this.#query(
      `SELECT principal_id AS "principalId", visitor_id AS "visitorId"
       FROM artifact_visitors
       WHERE installation_id = $1 AND artifact_id = $2
         AND consent_declaration_hash = $3 AND consent_granted`,
      [this.#installationId, artifactId, declarationHash],
    ));
  }

  async listDocuments(query: ListArtifactDocuments): Promise<ArtifactDocumentPage> {
    const {owner, scope} = documentAreaColumns(query.area);
    // One extra row shows whether documents remain after the page.
    return documentPageFromRows(artifactDocumentPageRowSchema.array().parse(
      await this.#query(
        `WITH available AS (
          SELECT document_id, size_bytes
          FROM artifact_documents
          WHERE installation_id = $1 AND artifact_id = $2 AND scope = $3
            AND owner_principal_id = $4 AND collection = $5 AND document_id > $6
          ORDER BY document_id
          LIMIT $7
        ), measured AS (
          SELECT document_id,
            row_number() OVER (ORDER BY document_id) AS position,
            sum(size_bytes) OVER (ORDER BY document_id) AS running_bytes
          FROM available
        )
        SELECT ${documentColumns},
          (SELECT count(*) FROM available) AS "availableRows"
        FROM measured
        JOIN artifact_documents AS document
          ON document.installation_id = $1 AND document.artifact_id = $2
          AND document.scope = $3 AND document.owner_principal_id = $4
          AND document.collection = $5
          AND document.document_id = measured.document_id
        ${authorOfDocument}
        WHERE measured.position = 1 OR (
          measured.position <= $8 AND measured.running_bytes <= $9
        )
        ORDER BY measured.position`,
        [
          this.#installationId,
          query.area.artifactId,
          scope,
          owner,
          query.collection,
          query.after ?? "",
          query.limit + 1,
          query.limit,
          query.maximumBytes,
        ],
      ),
    ));
  }

  async putDocument(command: PutArtifactDocument): Promise<number | null> {
    try {
      return await this.#database.run(this.#put(command));
    } catch (cause) {
      throw quotaFailure(cause, command.limits) ?? cause;
    }
  }

  async recordConsent(command: RecordDocumentConsent): Promise<boolean> {
    // The lock waits for a deletion of the artifact, which then leaves no row.
    const recorded = await this.#query(
      `INSERT INTO artifact_visitors (
         installation_id, artifact_id, principal_id, visitor_id, created_at,
         consent_declaration_hash, consent_granted, consent_answered_at,
         consent_email
       )
       SELECT installation_id, artifact_id, $3, $4, $5, declaration_hash, $6, $5,
         $8
       FROM artifact_runtime
       WHERE installation_id = $1 AND artifact_id = $2 AND declaration_hash = $7
       FOR KEY SHARE
       ON CONFLICT (installation_id, artifact_id, principal_id) DO UPDATE SET
         consent_declaration_hash = excluded.consent_declaration_hash,
         consent_granted = excluded.consent_granted,
         consent_answered_at = excluded.consent_answered_at,
         consent_email = excluded.consent_email
       RETURNING principal_id`,
      [
        this.#installationId,
        command.artifactId,
        command.principalId,
        command.visitorId,
        command.answeredAt,
        command.granted,
        command.declarationHash,
        command.emailGranted,
      ],
    );
    return recorded.length === 1;
  }

  #put(command: PutArtifactDocument) {
    const {address, principalId, visitorId, writeKey, writtenAt} = command;
    const {artifactId} = address.area;
    return Effect.gen({self: this}, function*() {
      const sql = yield* SqlClient;
      return yield* sql.withTransaction(Effect.gen({self: this}, function*() {
        const allowed = yield* this.#lockRuntime(
          command.projectId,
          artifactId,
          command.declarationHash,
        );
        if (!allowed) return null;
        const stored = yield* this.#findUse(address);
        if ((stored?.revision ?? null) !== command.expectedRevision) return null;
        const revision = yield* this.#takeRevisions(artifactId, command.limits, {
          bytes: command.sizeBytes - (stored?.sizeBytes ?? 0),
          documents: stored === null ? 1 : 0,
          revisions: 1,
        });
        yield* this.#store(command, {
          principalId,
          revision,
          visitorId,
          writeKey,
          writtenAt,
        });
        yield* this.#storeCollectionRevision(address, revision);
        yield* this.#requireInstallationSpace(command.limits);
        return revision;
      }));
    });
  }

  /** Check every condition before the first change, because null commits. */
  #applyBatch(command: ApplyDocumentBatch) {
    const installationId = this.#installationId;
    const {appliedAt, artifactId, deletions, principalId, receipt, writes} = command;
    return Effect.gen({self: this}, function*() {
      const sql = yield* SqlClient;
      return yield* sql.withTransaction(Effect.gen({self: this}, function*() {
        if (deletions.some(({recordsAction}) => recordsAction)) {
          yield* this.#lockArtifact(artifactId);
        }
        const allowed = yield* this.#lockRuntime(
          command.projectId,
          artifactId,
          command.declarationHash,
        );
        if (!allowed) return null;
        yield* sql`DELETE FROM artifact_document_batches
          WHERE installation_id = ${installationId}
            AND artifact_id = ${artifactId}
            AND applied_at < ${command.expireReceiptsBefore}`;
        const used = yield* sql`SELECT 1 FROM artifact_document_batches
          WHERE installation_id = ${installationId}
            AND artifact_id = ${artifactId} AND principal_id = ${principalId}
            AND idempotency_key = ${receipt.idempotencyKey}`;
        if (used.length > 0) return null;
        const change = {
          bytes: 0,
          documents: 0,
          revisions: deletions.length + writes.length,
        };
        for (const {address, expectedRevision} of deletions) {
          const stored = yield* this.#findUse(address);
          if (stored?.revision !== expectedRevision) return null;
          change.bytes -= stored.sizeBytes;
          change.documents -= 1;
        }
        for (const {address, expectedRevision, sizeBytes} of writes) {
          const stored = yield* this.#findUse(address);
          if ((stored?.revision ?? null) !== expectedRevision) return null;
          change.bytes += sizeBytes - (stored?.sizeBytes ?? 0);
          change.documents += stored === null ? 1 : 0;
        }
        // The deletions take the first revisions, and the writes take the others.
        const firstDeletion = yield* this.#takeRevisions(
          artifactId,
          writes.length === 0 ? null : command.limits,
          change,
        );
        const firstRevision = firstDeletion + deletions.length;
        for (const {address, recordsAction} of deletions) {
          yield* sql.unsafe(
            `DELETE FROM artifact_documents WHERE ${oneDocument}`,
            this.#addressValues(address),
          );
          if (recordsAction) {
            yield* this.#recordDeletion(artifactId, {
              authorizedByPrincipalId: command.authorizedByPrincipalId,
              deletedAt: appliedAt,
              principalId,
            });
          }
        }
        for (const write of writes) {
          yield* this.#store(write, {
            principalId,
            revision: firstRevision + write.revisionOffset,
            visitorId: command.visitorId,
            writeKey: null,
            writtenAt: appliedAt,
          });
        }
        for (const [index, {address}] of deletions.entries()) {
          yield* this.#storeCollectionRevision(address, firstDeletion + index);
        }
        for (const {address, revisionOffset} of writes) {
          yield* this.#storeCollectionRevision(
            address,
            firstRevision + revisionOffset,
          );
        }
        if (deletions.length > 0) yield* this.#forgetEmptyCollections(artifactId);
        if (writes.length > 0) {
          yield* this.#requireInstallationSpace(command.limits);
        }
        yield* sql`INSERT INTO artifact_document_batches (
            installation_id, artifact_id, principal_id, idempotency_key,
            input_digest, first_revision, existed_json, applied_at
          ) VALUES (
            ${installationId}, ${artifactId}, ${principalId},
            ${receipt.idempotencyKey}, ${receipt.inputDigest}, ${firstRevision},
            ${JSON.stringify(receipt.existed)}, ${appliedAt}
          )`;
        return firstRevision;
      }));
    });
  }

  #installationBytes() {
    const installationId = this.#installationId;
    return Effect.gen(function*() {
      const sql = yield* SqlClient;
      const rows = yield* sql`SELECT
          COALESCE(sum(document_bytes), 0) AS "installationBytes"
        FROM artifact_runtime
        WHERE installation_id = ${installationId}`;
      return installationBytesRowSchema.parse(rows[0]).installationBytes;
    });
  }

  /** Fail after the change, so the transaction ends without it. */
  #requireInstallationSpace(limits: DocumentQuotaLimits) {
    return Effect.flatMap(this.#installationBytes(), (bytes) =>
      bytes > limits.installationBytes
        ? Effect.fail(installationQuotaFailure(limits))
        : Effect.void);
  }

  /**
   * Record a change of one collection after the change. The changes of a batch
   * are not in the order of their revisions, so the highest one stays.
   */
  #storeCollectionRevision(address: DocumentAddress, revision: number) {
    const [installationId, artifactId, scope, owner, collection] =
      this.#addressValues(address);
    return Effect.gen(function*() {
      const sql = yield* SqlClient;
      yield* sql`INSERT INTO artifact_collection_revisions AS stored (
          installation_id, artifact_id, scope, owner_principal_id, collection,
          revision, is_empty
        ) VALUES (
          ${installationId}, ${artifactId}, ${scope}, ${owner}, ${collection},
          ${revision}, NOT EXISTS (
            SELECT 1 FROM artifact_documents
            WHERE installation_id = ${installationId}
              AND artifact_id = ${artifactId} AND scope = ${scope}
              AND owner_principal_id = ${owner} AND collection = ${collection}
          )
        )
        ON CONFLICT (
          installation_id, artifact_id, scope, owner_principal_id, collection
        ) DO UPDATE SET
          revision = GREATEST(stored.revision, excluded.revision),
          is_empty = excluded.is_empty`;
    });
  }

  /** Delete the old revisions of collections without documents. */
  #forgetEmptyCollections(artifactId: string) {
    const installationId = this.#installationId;
    return Effect.gen(function*() {
      const sql = yield* SqlClient;
      yield* sql`DELETE FROM artifact_collection_revisions
        WHERE installation_id = ${installationId}
          AND artifact_id = ${artifactId} AND is_empty AND revision < (
            SELECT last_revision - ${keptEmptyCollectionRevisions}::bigint
            FROM artifact_runtime
            WHERE installation_id = ${installationId}
              AND artifact_id = ${artifactId}
          )`;
    });
  }

  /** Read the revision and the size of one document. */
  #findUse(address: DocumentAddress) {
    const values = this.#addressValues(address);
    return Effect.gen(function*() {
      const sql = yield* SqlClient;
      const rows = yield* sql.unsafe<object>(
        `SELECT revision AS "revision", size_bytes AS "sizeBytes"
         FROM artifact_documents WHERE ${oneDocument}`,
        values,
      );
      return documentUseRowSchema.nullable().parse(rows[0] ?? null);
    });
  }

  #store(
    {address, expectedRevision, sizeBytes, valueJson}:
      Pick<BatchDocumentWrite, "address" | "expectedRevision" | "sizeBytes" | "valueJson">,
    {principalId, revision, visitorId, writeKey, writtenAt}:
      & Pick<PutArtifactDocument, "principalId" | "visitorId" | "writeKey" | "writtenAt">
      & {readonly revision: number},
  ) {
    const installationId = this.#installationId;
    const values = [
      ...this.#addressValues(address),
      valueJson,
      sizeBytes,
      revision,
      principalId,
      writtenAt,
      writeKey?.idempotencyKey ?? null,
      writeKey?.inputDigest ?? null,
    ];
    return Effect.gen(function*() {
      const sql = yield* SqlClient;
      if (expectedRevision !== null) {
        yield* sql.unsafe(
          `UPDATE artifact_documents
           SET value_json = $7, size_bytes = $8, revision = $9,
             last_writer_principal_id = $10, updated_at = $11,
             last_write_key = $12, last_write_digest = $13
           WHERE ${oneDocument}`,
          values,
        );
        return;
      }
      yield* sql`INSERT INTO artifact_visitors (
          installation_id, artifact_id, principal_id, visitor_id, created_at
        ) VALUES (
          ${installationId}, ${address.area.artifactId}, ${principalId},
          ${visitorId}, ${writtenAt}
        ) ON CONFLICT (installation_id, artifact_id, principal_id) DO NOTHING`;
      yield* sql.unsafe(
        `INSERT INTO artifact_documents (
          installation_id, artifact_id, scope, owner_principal_id,
          collection, document_id, value_json, size_bytes, revision,
          author_principal_id, last_writer_principal_id, created_at,
          updated_at, last_write_key, last_write_digest
        ) VALUES (
          $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $10, $11, $11, $12, $13
        )`,
        values,
      );
    });
  }

  /**
   * Record that a principal deleted the document of another person. The key is
   * unique in a project and a caller chooses other keys, so a predictable key
   * would let a member block this deletion.
   */
  #recordDeletion(
    artifactId: string,
    {authorizedByPrincipalId, deletedAt, principalId}: {
      readonly authorizedByPrincipalId: string | null;
      readonly deletedAt: string;
      readonly principalId: string;
    },
  ) {
    const installationId = this.#installationId;
    const action = artifactActionKinds.deleteRuntimeDocument;
    return Effect.gen(function*() {
      const sql = yield* SqlClient;
      yield* sql`INSERT INTO actions (
          installation_id, project_id, id, artifact_id, version_id, action,
          principal_id, authorized_by_principal_id, idempotency_key,
          created_at
        )
        SELECT installation_id, project_id, gen_random_uuid()::text, id,
          current_version_id, ${action}, ${principalId},
          ${authorizedByPrincipalId},
          ${action} || ':' || gen_random_uuid()::text, ${deletedAt}
        FROM artifacts
        WHERE installation_id = ${installationId} AND id = ${artifactId}`;
    });
  }

  /**
   * Change the counters, take new revisions, and return the first one. Null
   * keeps the limits, because a deletion can never exceed them.
   */
  #takeRevisions(
    artifactId: string,
    limits: PutArtifactDocument["limits"] | null,
    change: DocumentUsageChange,
  ) {
    const installationId = this.#installationId;
    return Effect.gen(function*() {
      const sql = yield* SqlClient;
      const rows = yield* sql`UPDATE artifact_runtime
        SET last_revision = last_revision + ${change.revisions},
          document_count = document_count + ${change.documents},
          document_bytes = document_bytes + ${change.bytes},
          maximum_document_count = COALESCE(
            ${limits?.artifactDocuments ?? null}, maximum_document_count
          ),
          maximum_document_bytes = COALESCE(
            ${limits?.artifactBytes ?? null}, maximum_document_bytes
          )
        WHERE installation_id = ${installationId}
          AND artifact_id = ${artifactId}
        RETURNING last_revision AS "lastRevision"`;
      const {lastRevision} = artifactLastRevisionRowSchema.parse(rows[0]);
      return lastRevision - change.revisions + 1;
    });
  }

  /**
   * Keep the artifact until the transaction ends. A deletion of the artifact
   * locks the artifact first, so a transaction that records an action must do
   * the same.
   */
  #lockArtifact(artifactId: string) {
    const installationId = this.#installationId;
    return Effect.gen(function*() {
      const sql = yield* SqlClient;
      yield* sql`SELECT 1 FROM artifacts
        WHERE installation_id = ${installationId} AND id = ${artifactId}
        FOR KEY SHARE`;
    });
  }

  /**
   * Lock the runtime row until the transaction ends. Returns false if the
   * declaration is not the expected one or the project does not accept work.
   */
  #lockRuntime(
    projectId: string,
    artifactId: string,
    declarationHash: string | null,
  ) {
    const installationId = this.#installationId;
    return Effect.gen(function*() {
      const sql = yield* SqlClient;
      const rows = yield* sql`SELECT 1
        FROM artifact_runtime AS runtime
        JOIN projects AS project
          ON project.installation_id = runtime.installation_id
          AND project.id = runtime.project_id
        WHERE runtime.installation_id = ${installationId}
          AND runtime.artifact_id = ${artifactId}
          AND runtime.project_id = ${projectId}
          AND runtime.declaration_hash IS NOT DISTINCT FROM ${declarationHash}
          AND project.archived_at IS NULL
        FOR UPDATE OF runtime
        FOR SHARE OF project`;
      return rows.length === 1;
    });
  }

  #addressValues(address: DocumentAddress) {
    return [this.#installationId, ...documentAddressValues(address)] as const;
  }

  #query(
    statement: string,
    parameters: readonly (boolean | number | string)[],
  ): Promise<readonly object[]> {
    return this.#database.run(Effect.gen(function*() {
      const sql = yield* SqlClient;
      return yield* sql.unsafe<object>(statement, parameters);
    }));
  }
}
