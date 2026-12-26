import {Effect} from "effect";
import {SqlClient} from "effect/unstable/sql/SqlClient";

import type {
  DocumentAddress,
  DocumentArea,
  DocumentUsage,
  StoredDocument,
  VisitorConsent,
} from "../core/artifact-data.js";
import {artifactActionKinds} from "../core/model.js";
import type {
  AcceptedVisitor,
  ArtifactDataRepository,
  ArtifactDocumentCount,
  ArtifactDocumentPage,
  DeleteArtifactDocument,
  ListArtifactDocuments,
  PutArtifactDocument,
  RecordDocumentConsent,
} from "../core/ports.js";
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

/** What a change adds to the counters of its artifact. */
interface DocumentUsageChange {
  readonly bytes: number;
  readonly documents: number;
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

  async deleteDocument(command: DeleteArtifactDocument): Promise<boolean> {
    const installationId = this.#installationId;
    const address = this.#addressValues(command.address);
    const {artifactId} = command.address.area;
    return this.#database.run(Effect.gen({self: this}, function*() {
      const sql = yield* SqlClient;
      return yield* sql.withTransaction(Effect.gen({self: this}, function*() {
        if (command.action !== null) {
          // The new action refers to the artifact. A deletion of the artifact
          // locks the artifact first, so this transaction must do the same.
          yield* sql`SELECT 1 FROM artifacts
            WHERE installation_id = ${installationId} AND id = ${artifactId}
            FOR KEY SHARE`;
        }
        const allowed = yield* this.#lockRuntime(
          command.projectId,
          artifactId,
          command.declarationHash,
        );
        if (!allowed) return false;
        const deleted = yield* sql.unsafe<{readonly sizeBytes: string}>(
          `DELETE FROM artifact_documents
           WHERE ${oneDocument} AND revision = $7
           RETURNING size_bytes AS "sizeBytes"`,
          [...address, command.expectedRevision],
        );
        const [document] = deleted;
        if (document === undefined) return false;
        yield* sql`UPDATE artifact_runtime
          SET document_count = document_count - 1,
            document_bytes = document_bytes - ${document.sizeBytes}
          WHERE installation_id = ${installationId}
            AND artifact_id = ${artifactId}`;
        if (command.action !== null) {
          const action = artifactActionKinds.deleteRuntimeDocument;
          // The key is unique in a project and a caller chooses other keys, so
          // a predictable key would let a member block this deletion.
          yield* sql`INSERT INTO actions (
              installation_id, project_id, id, artifact_id, version_id, action,
              principal_id, authorized_by_principal_id, idempotency_key,
              created_at
            )
            SELECT installation_id, project_id, gen_random_uuid()::text, id,
              current_version_id, ${action}, ${command.action.principalId},
              ${command.action.authorizedByPrincipalId},
              ${action} || ':' || gen_random_uuid()::text,
              ${command.deletedAt}
            FROM artifacts
            WHERE installation_id = ${installationId} AND id = ${artifactId}`;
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
    const installationId = this.#installationId;
    const address = this.#addressValues(command.address);
    const {artifactId} = command.address.area;
    return Effect.gen({self: this}, function*() {
      const sql = yield* SqlClient;
      return yield* sql.withTransaction(Effect.gen({self: this}, function*() {
        const allowed = yield* this.#lockRuntime(
          command.projectId,
          artifactId,
          command.declarationHash,
        );
        if (!allowed) return null;
        const [stored] = yield* sql.unsafe<{
          readonly revision: string;
          readonly sizeBytes: string;
        }>(
          `SELECT revision AS "revision", size_bytes AS "sizeBytes"
           FROM artifact_documents WHERE ${oneDocument}`,
          address,
        );
        const storedRevision = stored === undefined
          ? null
          : Number(stored.revision);
        if (storedRevision !== command.expectedRevision) return null;
        const revision = yield* this.#nextRevision(command, {
          bytes: command.sizeBytes - Number(stored?.sizeBytes ?? 0),
          documents: stored === undefined ? 1 : 0,
        });
        if (stored === undefined) {
          yield* sql`INSERT INTO artifact_visitors (
              installation_id, artifact_id, principal_id, visitor_id, created_at
            ) VALUES (
              ${installationId}, ${artifactId}, ${command.principalId},
              ${command.visitorId}, ${command.writtenAt}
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
            [
              ...address,
              command.valueJson,
              command.sizeBytes,
              revision,
              command.principalId,
              command.writtenAt,
              command.writeKey?.idempotencyKey ?? null,
              command.writeKey?.inputDigest ?? null,
            ],
          );
        } else {
          yield* sql.unsafe(
            `UPDATE artifact_documents
             SET value_json = $7, size_bytes = $8, revision = $9,
               last_writer_principal_id = $10, updated_at = $11,
               last_write_key = $12, last_write_digest = $13
             WHERE ${oneDocument}`,
            [
              ...address,
              command.valueJson,
              command.sizeBytes,
              revision,
              command.principalId,
              command.writtenAt,
              command.writeKey?.idempotencyKey ?? null,
              command.writeKey?.inputDigest ?? null,
            ],
          );
        }
        return revision;
      }));
    });
  }

  /** Take the next revision and count the change against the limits. */
  #nextRevision(
    {address, limits}: PutArtifactDocument,
    change: DocumentUsageChange,
  ) {
    const installationId = this.#installationId;
    return Effect.gen(function*() {
      const sql = yield* SqlClient;
      const rows = yield* sql`UPDATE artifact_runtime
        SET last_revision = last_revision + 1,
          document_count = document_count + ${change.documents},
          document_bytes = document_bytes + ${change.bytes},
          maximum_document_count = ${limits.artifactDocuments},
          maximum_document_bytes = ${limits.artifactBytes}
        WHERE installation_id = ${installationId}
          AND artifact_id = ${address.area.artifactId}
        RETURNING last_revision AS "revision"`;
      return documentRevisionRowSchema.parse(rows[0]).revision;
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
