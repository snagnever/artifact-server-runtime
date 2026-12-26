import {createHash} from "node:crypto";

import {Effect, Predicate, type Schema} from "effect";

import type {
  DocumentScope,
  DocumentUsage,
  DocumentValue,
  StoredDocument,
} from "../core/artifact-data.js";
import {
  DocumentConflict,
  DocumentTooLarge,
  DocumentWriteRejected,
  InvalidDocument,
  TextNotFound,
  TextNotUnique,
} from "../core/errors.js";
import type {ApplyDocumentBatch} from "../core/ports.js";
import {findPassage} from "../core/text-passage.js";
import {
  isJsonObject,
  mergeDocumentValue,
  parseDocumentValue,
} from "./document-input.js";
import {parseField} from "./document-query.js";

/** The largest number of writes in one batch. */
export const maximumBatchWrites = 50;

/** The largest total size of the values and texts of one batch, in bytes. */
export const maximumBatchBytes = 1024 * 1024;

/** How long the server recognizes a retry of a batch. */
export const batchReceiptHours = 24;

/** What one write of a batch does. */
export const batchOperations = {
  delete: "delete",
  merge: "merge",
  replaceText: "replace_text",
  set: "set",
} as const;

interface BatchTarget {
  readonly collection: string;
  readonly documentId: string;
  /**
   * The revision that the caller read, or 0 if the document must not exist.
   * Only a browser session can send null, which accepts each revision.
   */
  readonly expectedRevision: number | null;
  readonly scope: DocumentScope;
}

/** One write of a batch. */
export type BatchWrite =
  | BatchTarget & {readonly op: typeof batchOperations.delete}
  | BatchTarget & {
    readonly op: typeof batchOperations.merge | typeof batchOperations.set;
    readonly value: Schema.Json;
  }
  | BatchTarget & {
    /** The keys that lead to a text of the value. */
    readonly field: readonly string[];
    readonly newText: string;
    /** Occurs exactly once in the text. */
    readonly oldText: string;
    readonly op: typeof batchOperations.replaceText;
  };

/** The result of one write of a batch. It leaves out the stored value. */
export interface BatchWriteResult {
  readonly collection: string;
  /** Whether the document existed before the batch. */
  readonly existed: boolean;
  readonly id: string;
  readonly op: BatchWrite["op"];
  /** The new revision, or null after a deletion. */
  readonly revision: number | null;
  readonly scope: DocumentScope;
}

/** The result of one batch, with one entry for each write in the same order. */
export interface DocumentBatchResult {
  readonly appliedAt: string;
  /** True if an earlier request with this idempotency key applied the batch. */
  readonly replayed: boolean;
  readonly results: readonly BatchWriteResult[];
}

/** Check the size of a batch and that no document occurs twice. */
export const parseBatch = Effect.fnUntraced(function*(
  writes: readonly BatchWrite[],
): Effect.fn.Return<
  void,
  DocumentTooLarge | DocumentWriteRejected | InvalidDocument
> {
  if (writes.length === 0 || writes.length > maximumBatchWrites) {
    yield* new InvalidDocument({
      message: `A batch has 1 to ${maximumBatchWrites} writes.`,
    });
  }
  const bytes = writes.reduce((total, write) => total + inputBytes(write), 0);
  if (bytes > maximumBatchBytes) {
    yield* new DocumentTooLarge({
      message: `The values of a batch can use at most ${maximumBatchBytes} bytes.`,
    });
  }
  const documents = new Set<string>();
  for (const [index, {collection, documentId, scope}] of writes.entries()) {
    const document = JSON.stringify([scope, collection, documentId]);
    if (documents.has(document)) {
      yield* rejectWrite(index)(new InvalidDocument({
        message: "The batch has an earlier write to the same document.",
      }));
    }
    documents.add(document);
  }
});

/** Calculate the new value of one document, or null for a deletion. */
export const batchWriteValue = Effect.fnUntraced(function*(
  write: BatchWrite,
  stored: StoredDocument | null,
): Effect.fn.Return<
  DocumentValue | null,
  DocumentConflict | InvalidDocument | TextNotFound | TextNotUnique
> {
  if (write.op === batchOperations.delete) return null;
  if (write.op !== batchOperations.replaceText) {
    const value = yield* parseDocumentValue(write.value);
    return write.op === batchOperations.set
      ? value
      : mergeDocumentValue(stored?.document.value ?? {}, value);
  }
  if (stored === null) {
    return yield* new DocumentConflict({message: "The document does not exist."});
  }
  yield* parseField(write.field);
  return yield* replaceText(stored.document.value, write.field, write);
});

/** Replace the only occurrence of a text in one field of a document. */
const replaceText = Effect.fnUntraced(function*(
  value: DocumentValue,
  field: readonly string[],
  change: {readonly newText: string; readonly oldText: string},
): Effect.fn.Return<
  DocumentValue,
  InvalidDocument | TextNotFound | TextNotUnique
> {
  const [key = "", ...rest] = field;
  const current = Object.hasOwn(value, key) ? value[key] : undefined;
  if (rest.length > 0 && current !== undefined && isJsonObject(current)) {
    return withMember(value, key, yield* replaceText(current, rest, change));
  }
  if (rest.length > 0 || !Predicate.isString(current)) {
    return yield* new InvalidDocument({
      message: "The field of the document is not a text.",
    });
  }
  const {newText, oldText} = change;
  if (oldText === "") {
    return yield* new InvalidDocument({message: "The text to replace is empty."});
  }
  const {count, first: start} = findPassage(current, oldText);
  if (count === 0) {
    return yield* new TextNotFound({
      message: "The text to replace does not occur in the field.",
    });
  }
  if (count > 1) {
    return yield* new TextNotUnique({
      message:
        "The text to replace occurs more than once in the field. Add text around it.",
    });
  }
  return withMember(
    value,
    key,
    current.slice(0, start) + newText + current.slice(start + oldText.length),
  );
});

/** Replace one member and keep the order. `__proto__` stays ordinary data. */
function withMember(
  value: DocumentValue,
  key: string,
  member: Schema.Json,
): DocumentValue {
  return Object.fromEntries(
    Object.entries(value).map(([name, previous]) =>
      [name, name === key ? member : previous]
    ),
  );
}

/** Add the index of a write to its failure. */
export function rejectWrite(
  index: number,
): (reason: DocumentWriteRejected["reason"]) => DocumentWriteRejected {
  return (reason) =>
    new DocumentWriteRejected({
      index,
      message: `writes[${index}] failed, so the batch changed nothing. ${reason.message}`,
      reason,
    });
}

/** Digest the input of a batch. Its key is specific to one artifact. */
export function batchDigest(writes: readonly BatchWrite[]): string {
  return createHash("sha256").update(JSON.stringify(writes.map((write) => [
    write.op,
    write.scope,
    write.collection,
    write.documentId,
    write.expectedRevision,
    ...inputParts(write),
  ]))).digest("hex");
}

function inputParts(write: BatchWrite): readonly Schema.Json[] {
  if (write.op === batchOperations.delete) return [];
  return write.op === batchOperations.replaceText
    ? [write.field, write.oldText, write.newText]
    : [write.value];
}

function inputBytes(write: BatchWrite): number {
  return Buffer.byteLength(JSON.stringify(inputParts(write)), "utf8");
}

/** What one write of a batch does to the quota. */
export interface BatchWriteUsage {
  /** The stored size, or null if the document does not exist. */
  readonly previousBytes: number | null;
  /** The new size, or null for a deletion. */
  readonly sizeBytes: number | null;
}

/** The size of a stored value. The database has the same JSON text. */
export function documentValueBytes(value: DocumentValue): number {
  return Buffer.byteLength(JSON.stringify(value), "utf8");
}

/** How many bytes one write adds to the quota, or removes from it. */
export function addedBytes({previousBytes, sizeBytes}: BatchWriteUsage): number {
  return (sizeBytes ?? 0) - (previousBytes ?? 0);
}

/**
 * Find the write that exceeds the quota: the first one that does not fit after
 * each deletion and each reduction of the batch.
 */
export function findQuotaExcess(
  writes: readonly BatchWriteUsage[],
  usage: DocumentUsage,
  limits: ApplyDocumentBatch["limits"],
): number {
  let bytes = usage.documentBytes;
  let count = usage.documentCount;
  for (const write of writes) {
    bytes += Math.min(0, addedBytes(write));
    if (write.sizeBytes === null && write.previousBytes !== null) count -= 1;
  }
  const excess = writes.findIndex((write) => {
    if (write.sizeBytes === null) return false;
    bytes += Math.max(0, addedBytes(write));
    if (write.previousBytes === null) count += 1;
    return bytes > limits.artifactBytes || count > limits.artifactDocuments;
  });
  // Another request can release space before this calculation.
  return excess === -1
    ? writes.findLastIndex(({sizeBytes}) => sizeBytes !== null)
    : excess;
}
