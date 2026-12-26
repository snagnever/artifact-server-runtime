import {Schema} from "effect";
import {z} from "zod";

import {
  type DocumentAddress,
  type DocumentArea,
  documentScopes,
  type StoredDocument,
} from "../core/artifact-data.js";
import {DataQuotaExceeded} from "../core/errors.js";
import type {
  AppliedDocumentBatch,
  ArtifactDocumentPage,
  DocumentQuotaLimits,
} from "../core/ports.js";

const decodeExisted = Schema.decodeUnknownSync(
  Schema.fromJsonString(Schema.Array(Schema.Boolean)),
);

/** The owner column of a shared document. No principal has an empty ID. */
export const sharedDocumentOwner = "";

const decodeValue = Schema.decodeUnknownSync(
  Schema.fromJsonString(Schema.JsonObject),
);

/** Validates the revision of one stored document or of one change. */
export const documentRevisionRowSchema = z.object({
  revision: z.coerce.number().int().positive(),
});

/** Validates the revision counter of one artifact. */
export const artifactLastRevisionRowSchema = z.object({
  lastRevision: z.coerce.number().int().nonnegative(),
});

/** Validates the stored receipt of one batch. */
export const documentBatchRowSchema = z.object({
  appliedAt: z.string(),
  existedJson: z.string(),
  firstRevision: z.coerce.number().int().positive(),
  idempotencyKey: z.string(),
  inputDigest: z.string(),
});

/** Validates the selected columns of one stored document. */
export const artifactDocumentRowSchema = z.object({
  author: z.string(),
  authorPrincipalId: z.string(),
  collection: z.string(),
  createdAt: z.string(),
  id: z.string(),
  lastWriteDigest: z.string().nullable(),
  lastWriteKey: z.string().nullable(),
  lastWriterPrincipalId: z.string(),
  revision: z.coerce.number().int().positive(),
  updatedAt: z.string(),
  valueJson: z.string(),
});

/** Validates one row of a document page. */
export const artifactDocumentPageRowSchema = artifactDocumentRowSchema.extend({
  availableRows: z.coerce.number().int().positive(),
});

/** Validates one row of a document count. */
export const artifactDocumentCountRowSchema = z.object({
  collection: z.string(),
  documentCount: z.coerce.number().int().positive(),
});

/** Validates the quota counters of one artifact. */
export const artifactDocumentUsageRowSchema = z.object({
  documentBytes: z.coerce.number().int().nonnegative(),
  documentCount: z.coerce.number().int().nonnegative(),
});

/** Validates the use of one collection. */
export const collectionUsageRowSchema = artifactDocumentUsageRowSchema.extend({
  collection: z.string(),
  scope: z.enum(documentScopes),
});

/** Validates the name of one collection. */
export const changedCollectionRowSchema = z.object({
  collection: z.string(),
  scope: z.enum(documentScopes),
});

/** Validates the ID of one principal for an artifact. */
export const visitorIdRowSchema = z.object({visitorId: z.string()});

/** Validates the write count of one principal. */
export const documentWriteCountRowSchema = z.object({
  minute: z.coerce.number().int().nonnegative(),
  writes: z.coerce.number().int().nonnegative(),
});

/** Validates the total size of the documents of an installation. */
export const installationBytesRowSchema = z.object({
  installationBytes: z.coerce.number().int().nonnegative(),
});

/** Validates a stored answer. SQLite and D1 keep a Boolean as 0 or 1. */
export const documentConsentRowSchema = z.object({
  declarationHash: z.string(),
  emailGranted: z.coerce.boolean(),
  granted: z.coerce.boolean(),
  visitorId: z.string(),
});

/** Validates one person who accepted a declaration. */
export const acceptedVisitorRowSchema = z.object({
  principalId: z.string(),
  visitorId: z.string(),
});

/** Convert one stored row into a document. */
export function storedDocumentFromRow(
  row: z.infer<typeof artifactDocumentRowSchema>,
): StoredDocument {
  return {
    authorPrincipalId: row.authorPrincipalId,
    document: {
      author: row.author,
      collection: row.collection,
      createdAt: row.createdAt,
      id: row.id,
      revision: row.revision,
      updatedAt: row.updatedAt,
      value: decodeValue(row.valueJson),
    },
    lastWriteKey: row.lastWriteKey === null || row.lastWriteDigest === null
      ? null
      : {idempotencyKey: row.lastWriteKey, inputDigest: row.lastWriteDigest},
    lastWriterPrincipalId: row.lastWriterPrincipalId,
  };
}

/** Convert one stored row into the receipt of a batch. */
export function documentBatchFromRow(
  {existedJson, ...row}: z.infer<typeof documentBatchRowSchema>,
): AppliedDocumentBatch {
  return {...row, existed: decodeExisted(existedJson)};
}

/** Convert the rows of one page into its documents. */
export function documentPageFromRows(
  rows: readonly z.infer<typeof artifactDocumentPageRowSchema>[],
): ArtifactDocumentPage {
  return {
    documents: rows.map(({availableRows: _availableRows, ...row}) =>
      storedDocumentFromRow(row)
    ),
    hasMore: (rows[0]?.availableRows ?? 0) > rows.length,
  };
}

/** The columns that select one document, in primary key order. */
export function documentAddressValues(
  {area, collection, documentId}: DocumentAddress,
) {
  const {owner, scope} = documentAreaColumns(area);
  return [area.artifactId, scope, owner, collection, documentId] as const;
}

/** The scope and owner columns that select one area. */
export function documentAreaColumns(area: DocumentArea) {
  return area.scope === documentScopes.shared
    ? {owner: sharedDocumentOwner, scope: area.scope}
    : {owner: area.ownerPrincipalId, scope: area.scope};
}

/**
 * Convert a violated quota constraint into a failure. The message of the
 * database names the constraint, and a client can wrap it in other errors.
 */
export function quotaFailure(
  cause: unknown,
  limits: DocumentQuotaLimits,
): DataQuotaExceeded | null {
  if (!(cause instanceof Error)) return null;
  if (cause.message.includes("artifact_runtime_document_count_quota")) {
    return new DataQuotaExceeded({
      message: `The artifact can hold at most ${limits.artifactDocuments} documents.`,
    });
  }
  if (cause.message.includes("artifact_runtime_document_bytes_quota")) {
    return new DataQuotaExceeded({
      message:
        `The documents of the artifact can use at most ${limits.artifactBytes} bytes.`,
    });
  }
  return quotaFailure(cause.cause, limits);
}

/** The failure of a write that the installation has no space for. */
export function installationQuotaFailure(
  {installationBytes}: Pick<DocumentQuotaLimits, "installationBytes">,
): DataQuotaExceeded {
  return new DataQuotaExceeded({
    message:
      `The documents of all artifacts can use at most ${installationBytes} bytes. An operator can change this limit.`,
  });
}
