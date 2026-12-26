import {keptEmptyCollectionRevisions} from "../core/artifact-data.js";

/**
 * The document tables of SQLite and Cloudflare D1, which runs SQLite.
 *
 * The triggers count every document in the row of its artifact. The CHECK
 * constraints of that row then refuse a write above the limits, in the same
 * transaction. A deletion only lowers these counters, so it always succeeds.
 */

/**
 * Add the counters and limits to `artifact_runtime`. Run these statements in
 * one transaction, and only if the table has no `last_revision` column.
 */
export const artifactDocumentCounterStatements = [
  `ALTER TABLE artifact_runtime ADD COLUMN last_revision
    INTEGER NOT NULL DEFAULT 0 CHECK (last_revision >= 0)`,
  `ALTER TABLE artifact_runtime ADD COLUMN document_count
    INTEGER NOT NULL DEFAULT 0 CHECK (document_count >= 0)`,
  `ALTER TABLE artifact_runtime ADD COLUMN document_bytes
    INTEGER NOT NULL DEFAULT 0 CHECK (document_bytes >= 0)`,
  `ALTER TABLE artifact_runtime ADD COLUMN maximum_document_count
    INTEGER NOT NULL DEFAULT 0
    CONSTRAINT artifact_runtime_document_count_quota
    CHECK (document_count <= maximum_document_count)`,
  `ALTER TABLE artifact_runtime ADD COLUMN maximum_document_bytes
    INTEGER NOT NULL DEFAULT 0
    CONSTRAINT artifact_runtime_document_bytes_quota
    CHECK (document_bytes <= maximum_document_bytes)`,
] as const;

/**
 * The body of the triggers for a stored document. The writes of a batch are not
 * in the order of their revisions, so the highest one stays.
 */
const storeCollectionRevision =
  `INSERT INTO artifact_collection_revisions (
    artifact_id, scope, owner_principal_id, collection, revision, is_empty
  ) VALUES (
    NEW.artifact_id, NEW.scope, NEW.owner_principal_id, NEW.collection,
    NEW.revision, 0
  ) ON CONFLICT (artifact_id, scope, owner_principal_id, collection)
  DO UPDATE SET revision = max(revision, excluded.revision), is_empty = 0;`;

/** Create the visitor and document tables, unless they exist. */
export const artifactDocumentTableStatements = [
  `CREATE TABLE IF NOT EXISTS artifact_visitors (
    artifact_id TEXT NOT NULL REFERENCES artifact_runtime(artifact_id),
    principal_id TEXT NOT NULL,
    visitor_id TEXT NOT NULL UNIQUE,
    created_at TEXT NOT NULL,
    PRIMARY KEY (artifact_id, principal_id)
  ) STRICT`,
  `CREATE TABLE IF NOT EXISTS artifact_documents (
    artifact_id TEXT NOT NULL REFERENCES artifact_runtime(artifact_id),
    scope TEXT NOT NULL CHECK (scope IN ('personal', 'shared')),
    owner_principal_id TEXT NOT NULL,
    collection TEXT NOT NULL,
    document_id TEXT NOT NULL,
    size_bytes INTEGER NOT NULL CHECK (size_bytes > 0),
    revision INTEGER NOT NULL CHECK (revision > 0),
    author_principal_id TEXT NOT NULL,
    last_writer_principal_id TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    value_json TEXT NOT NULL,
    PRIMARY KEY (
      artifact_id, scope, owner_principal_id, collection, document_id
    ),
    FOREIGN KEY (artifact_id, author_principal_id)
      REFERENCES artifact_visitors(artifact_id, principal_id),
    CHECK ((scope = 'shared') = (owner_principal_id = ''))
  ) STRICT`,
  `CREATE TRIGGER IF NOT EXISTS artifact_documents_count_insert
    AFTER INSERT ON artifact_documents
    BEGIN
      UPDATE artifact_runtime
      SET document_count = document_count + 1,
        document_bytes = document_bytes + NEW.size_bytes
      WHERE artifact_id = NEW.artifact_id;
    END`,
  `CREATE TRIGGER IF NOT EXISTS artifact_documents_count_update
    AFTER UPDATE OF size_bytes ON artifact_documents
    BEGIN
      UPDATE artifact_runtime
      SET document_bytes = document_bytes - OLD.size_bytes + NEW.size_bytes
      WHERE artifact_id = NEW.artifact_id;
    END`,
  `CREATE TRIGGER IF NOT EXISTS artifact_documents_count_delete
    AFTER DELETE ON artifact_documents
    BEGIN
      UPDATE artifact_runtime
      SET document_count = document_count - 1,
        document_bytes = document_bytes - OLD.size_bytes
      WHERE artifact_id = OLD.artifact_id;
    END`,
] as const;

/**
 * Add the consent of each visitor. Run these statements in one transaction, and
 * only if the table `artifact_visitors` has no `consent_declaration_hash`
 * column.
 */
export const artifactConsentStatements = [
  "ALTER TABLE artifact_visitors ADD COLUMN consent_declaration_hash TEXT",
  `ALTER TABLE artifact_visitors ADD COLUMN consent_granted INTEGER
    CHECK (consent_granted IN (0, 1))`,
  `ALTER TABLE artifact_visitors ADD COLUMN consent_answered_at TEXT CHECK (
    (consent_declaration_hash IS NULL) = (consent_granted IS NULL)
    AND (consent_declaration_hash IS NULL) = (consent_answered_at IS NULL)
  )`,
] as const;

/**
 * Create the receipts of applied batches, unless they exist. A batch without
 * its conditions cannot store a receipt, because `existed_json` is then null.
 */
export const artifactDocumentBatchStatements = [
  `CREATE TABLE IF NOT EXISTS artifact_document_batches (
    artifact_id TEXT NOT NULL REFERENCES artifact_runtime(artifact_id),
    principal_id TEXT NOT NULL,
    idempotency_key TEXT NOT NULL,
    input_digest TEXT NOT NULL,
    first_revision INTEGER NOT NULL CHECK (first_revision > 0),
    existed_json TEXT NOT NULL,
    applied_at TEXT NOT NULL,
    PRIMARY KEY (artifact_id, principal_id, idempotency_key)
  ) STRICT`,
] as const;

/**
 * Create the write counts, unless they exist. Each principal has one row in each
 * artifact, for the last minute with a write.
 */
export const artifactDocumentWriteCountStatement =
  `CREATE TABLE IF NOT EXISTS artifact_document_write_counts (
    artifact_id TEXT NOT NULL REFERENCES artifact_runtime(artifact_id),
    principal_id TEXT NOT NULL,
    minute INTEGER NOT NULL,
    write_count INTEGER NOT NULL CHECK (write_count >= 0),
    PRIMARY KEY (artifact_id, principal_id)
  ) STRICT`;

/**
 * Add writes to the count of one principal. The parameters are the principal,
 * the minute, the writes, and the artifact. If the clock of another server is
 * less than one minute ahead, the row can already have the next minute.
 */
export const countDocumentWritesStatement =
  `INSERT INTO artifact_document_write_counts AS counted (
    artifact_id, principal_id, minute, write_count
  )
  SELECT artifact_id, ?, ?, ? FROM artifact_runtime WHERE artifact_id = ?
  ON CONFLICT (artifact_id, principal_id) DO UPDATE SET
    minute = CASE WHEN counted.minute = excluded.minute + 1
      THEN counted.minute ELSE excluded.minute END,
    write_count = excluded.write_count + CASE
      WHEN counted.minute IN (excluded.minute, excluded.minute + 1)
      THEN counted.write_count ELSE 0 END
  RETURNING minute, write_count AS writes`;

/**
 * Add the idempotency key of the last write of each document. Run these
 * statements in one transaction, and only if the table `artifact_documents` has
 * no `last_write_key` column.
 */
export const artifactDocumentWriteKeyStatements = [
  "ALTER TABLE artifact_documents ADD COLUMN last_write_key TEXT",
  `ALTER TABLE artifact_documents ADD COLUMN last_write_digest TEXT
    CHECK ((last_write_key IS NULL) = (last_write_digest IS NULL))`,
] as const;

/**
 * Add the separate answer to the email question. Run this statement only if the
 * table `artifact_visitors` has no `consent_email` column. An earlier answer
 * did not include an email address.
 */
export const artifactEmailConsentStatement =
  `ALTER TABLE artifact_visitors ADD COLUMN consent_email INTEGER NOT NULL
    DEFAULT 0 CHECK (consent_email IN (0, 1))`;

/**
 * Create the last revision of each collection, unless the table exists. Run
 * these statements in one transaction. The triggers apply to each change, so no
 * write can leave them out. A deletion takes a new revision.
 */
export const artifactCollectionRevisionStatements = [
  `CREATE TABLE artifact_collection_revisions (
    artifact_id TEXT NOT NULL REFERENCES artifact_runtime(artifact_id),
    scope TEXT NOT NULL CHECK (scope IN ('personal', 'shared')),
    owner_principal_id TEXT NOT NULL,
    collection TEXT NOT NULL,
    revision INTEGER NOT NULL CHECK (revision > 0),
    is_empty INTEGER NOT NULL CHECK (is_empty IN (0, 1)),
    PRIMARY KEY (artifact_id, scope, owner_principal_id, collection)
  ) STRICT`,
  `CREATE INDEX artifact_collection_revisions_changed
    ON artifact_collection_revisions (artifact_id, revision)`,
  `INSERT INTO artifact_collection_revisions (
      artifact_id, scope, owner_principal_id, collection, revision, is_empty
    )
    SELECT artifact_id, scope, owner_principal_id, collection, max(revision), 0
    FROM artifact_documents
    GROUP BY artifact_id, scope, owner_principal_id, collection`,
  `CREATE TRIGGER artifact_documents_revision_insert
    AFTER INSERT ON artifact_documents
    BEGIN ${storeCollectionRevision} END`,
  `CREATE TRIGGER artifact_documents_revision_update
    AFTER UPDATE OF revision ON artifact_documents
    BEGIN ${storeCollectionRevision} END`,
  `CREATE TRIGGER artifact_documents_revision_delete
    AFTER DELETE ON artifact_documents
    BEGIN
      UPDATE artifact_runtime SET last_revision = last_revision + 1
      WHERE artifact_id = OLD.artifact_id;
      INSERT INTO artifact_collection_revisions (
        artifact_id, scope, owner_principal_id, collection, revision, is_empty
      )
      SELECT artifact_id, OLD.scope, OLD.owner_principal_id, OLD.collection,
        last_revision, NOT EXISTS (
          SELECT 1 FROM artifact_documents
          WHERE artifact_id = OLD.artifact_id AND scope = OLD.scope
            AND owner_principal_id = OLD.owner_principal_id
            AND collection = OLD.collection
        )
      FROM artifact_runtime
      WHERE artifact_id = OLD.artifact_id
      ON CONFLICT (artifact_id, scope, owner_principal_id, collection)
      DO UPDATE SET revision = excluded.revision, is_empty = excluded.is_empty;
      DELETE FROM artifact_collection_revisions
      WHERE artifact_id = OLD.artifact_id AND is_empty = 1 AND revision < (
        SELECT last_revision - ${keptEmptyCollectionRevisions}
        FROM artifact_runtime WHERE artifact_id = OLD.artifact_id
      );
    END`,
] as const;

/** Read the revision of the last change of one artifact. */
export const findLastRevisionStatement =
  `SELECT last_revision AS lastRevision FROM artifact_runtime
   WHERE artifact_id = ?`;

/**
 * Read the collections of the shared area and of one personal area that changed
 * after a revision. The parameters are the artifact, the revision, and the owner
 * of the personal area.
 */
export const changedCollectionsStatement =
  `SELECT scope, collection FROM artifact_collection_revisions
   WHERE artifact_id = ? AND revision > ? AND owner_principal_id IN ('', ?)
   ORDER BY scope, collection`;
