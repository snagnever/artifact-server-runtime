import {createHash} from "node:crypto";

import {Effect, Option, Predicate, Schema} from "effect";

import {isJsonObject} from "./document-input.js";
import type {ArtifactDocument, DocumentScope} from "../core/artifact-data.js";
import {InvalidDocument} from "../core/errors.js";

/*
 * Filters and orders the documents of one collection.
 *
 * The server compares the values itself. The JSON functions of SQLite and
 * Postgres differ in their types, their text order, and their treatment of
 * some characters, so a comparison in the database would not give the same
 * result on each of them.
 */

/** How one condition compares the value of a field. */
export const documentQueryOperators = {
  contains: "contains",
  eq: "eq",
  exists: "exists",
  gt: "gt",
  gte: "gte",
  in: "in",
  lt: "lt",
  lte: "lte",
  ne: "ne",
} as const;

/** One comparison of a condition. */
export type DocumentQueryOperator =
  (typeof documentQueryOperators)[keyof typeof documentQueryOperators];

/** The two directions of an order. */
export const documentOrderDirections = {asc: "asc", desc: "desc"} as const;

/** One direction of an order. */
export type DocumentOrderDirection =
  (typeof documentOrderDirections)[keyof typeof documentOrderDirections];

/** The most conditions of one query. */
export const maximumQueryConditions = 10;

/** The most keys that select one field. */
export const maximumQueryFieldKeys = 4;

/** The most values of one `in` condition. */
export const maximumQueryChoices = 20;

/** The longest cursor that a query accepts. It is longer than any valid one. */
export const maximumQueryCursorCharacters = 4_096;

const maximumFieldKeyCharacters = 64;
const maximumQueryTextCharacters = 1_024;
/** A cursor contains the last order value, so a long text must not enter it. */
const orderedTextCharacters = 256;

/** The names that select a field of the document record, not of its value. */
const recordFields = {
  $author: (document: ArtifactDocument) => document.author,
  $createdAt: (document: ArtifactDocument) => document.createdAt,
  $id: (document: ArtifactDocument) => document.id,
  $updatedAt: (document: ArtifactDocument) => document.updatedAt,
} as const;

type Scalar = boolean | null | number | string;

/** One condition as a caller sends it. */
export interface DocumentQueryCondition {
  /** The keys that lead to the field, from the outside to the inside. */
  readonly field: readonly string[];
  readonly op: DocumentQueryOperator;
  readonly value: Schema.Json;
}

/** The field that sorts the documents. */
export interface DocumentQueryOrder {
  readonly direction: DocumentOrderDirection;
  readonly field: readonly string[];
}

/** Which documents of a collection a caller asks for, and in which order. */
export interface DocumentQuery {
  /** Sort by document ID if this is null. */
  readonly orderBy: DocumentQueryOrder | null;
  readonly where: readonly DocumentQueryCondition[];
}

/** The collection of a query. A cursor belongs to exactly one. */
export interface DocumentQuerySource {
  readonly artifactId: string;
  readonly collection: string;
  readonly scope: DocumentScope;
}

/** The place of one document in the order of a query. */
interface DocumentPosition {
  readonly id: string;
  /** Undefined if the document has no value that can be sorted. */
  readonly key: Scalar | undefined;
}

/** One page of the documents that match a query. */
export interface DocumentSelectionPage {
  readonly documents: readonly ArtifactDocument[];
  readonly nextCursor: string | null;
}

/** Collects one page of a query while the caller reads the collection. */
export interface DocumentSelection {
  /** Consider one document. Each document can be offered once. */
  readonly offer: (document: ArtifactDocument) => void;
  readonly page: () => DocumentSelectionPage;
  /** Read the collection after this ID, or from its start. */
  readonly startAfter: string | null;
  /** True if no later document ID can change the page. */
  readonly isComplete: () => boolean;
}

/** The size of a page, and the place where it starts. */
export interface DocumentSelectionRequest {
  readonly cursor: string | null;
  readonly limit: number;
  readonly maximumBytes: number;
}

const cursorSchema = Schema.fromJsonString(Schema.Struct({
  id: Schema.String,
  key: Schema.optionalKey(
    Schema.Union([Schema.Null, Schema.Boolean, Schema.Finite, Schema.String]),
  ),
  query: Schema.String,
}));
const decodeCursor = Schema.decodeUnknownOption(cursorSchema);

/** Validate a query and prepare the selection of one page. */
export const selectDocuments = Effect.fnUntraced(function*(
  source: DocumentQuerySource,
  query: DocumentQuery,
  request: DocumentSelectionRequest,
): Effect.fn.Return<DocumentSelection, InvalidDocument> {
  if (query.where.length > maximumQueryConditions) {
    return yield* invalidQuery(
      `A query can have at most ${maximumQueryConditions} conditions.`,
    );
  }
  const conditions = yield* Effect.forEach(query.where, parseCondition);
  if (query.orderBy !== null) yield* parseField(query.orderBy.field);
  const digest = queryDigest(source, query);
  const start = request.cursor === null
    ? null
    : yield* parseCursor(request.cursor, digest);
  return createSelection(conditions, query.orderBy, start, digest, request);
});

type DocumentTest = (document: ArtifactDocument) => boolean;

function createSelection(
  conditions: readonly DocumentTest[],
  orderBy: DocumentQueryOrder | null,
  start: DocumentPosition | null,
  digest: string,
  {limit, maximumBytes}: DocumentSelectionRequest,
): DocumentSelection {
  /** The best documents in order. The last one can be outside the page. */
  let candidates: {
    readonly document: ArtifactDocument;
    readonly position: DocumentPosition;
    readonly sizeBytes: number;
  }[] = [];
  let hasMore = false;
  const compare = (left: DocumentPosition, right: DocumentPosition) =>
    comparePositions(left, right, orderBy?.direction ?? documentOrderDirections.asc);

  const offer = (document: ArtifactDocument): void => {
    if (!conditions.every((matches) => matches(document))) return;
    const position = {
      id: document.id,
      key: orderBy === null ? undefined : orderKey(fieldValue(document, orderBy.field)),
    };
    if (start !== null && compare(position, start) <= 0) return;
    const last = candidates.at(-1);
    if (hasMore && last !== undefined && compare(position, last.position) > 0) return;
    const index = candidates.findIndex((candidate) =>
      compare(position, candidate.position) < 0
    );
    candidates.splice(index === -1 ? candidates.length : index, 0, {
      document,
      position,
      sizeBytes: Buffer.byteLength(JSON.stringify(document.value), "utf8"),
    });
    const pageLength = lengthOfPage(candidates, limit, maximumBytes);
    if (pageLength === candidates.length) return;
    hasMore = true;
    candidates = candidates.slice(0, pageLength + 1);
  };

  return {
    isComplete: () => orderBy === null && hasMore,
    offer,
    page: () => {
      const page = hasMore ? candidates.slice(0, -1) : candidates;
      const last = page.at(-1);
      return {
        documents: page.map(({document}) => document),
        nextCursor: hasMore && last !== undefined
          ? encodeCursor(last.position, digest)
          : null,
      };
    },
    startAfter: orderBy === null ? start?.id ?? null : null,
  };
}

/** A page ends before its documents exceed the size, except the first one. */
function lengthOfPage(
  candidates: readonly {readonly sizeBytes: number}[],
  limit: number,
  maximumBytes: number,
): number {
  let total = 0;
  for (const [index, {sizeBytes}] of candidates.entries()) {
    total += sizeBytes;
    if (index === limit || (index > 0 && total > maximumBytes)) return index;
  }
  return candidates.length;
}

const parseCondition = Effect.fnUntraced(function*(
  {field, op, value}: DocumentQueryCondition,
): Effect.fn.Return<DocumentTest, InvalidDocument> {
  yield* parseField(field);
  const test = yield* parseTest(op, value);
  return (document) => test(fieldValue(document, field));
});

type ValueTest = (stored: Schema.Json | undefined) => boolean;

const parseTest = Effect.fnUntraced(function*(
  op: DocumentQueryOperator,
  value: Schema.Json,
): Effect.fn.Return<ValueTest, InvalidDocument> {
  if (op === documentQueryOperators.exists) {
    if (!Predicate.isBoolean(value)) {
      return yield* invalidQuery("The value of an exists condition is true or false.");
    }
    return (stored) => (stored !== undefined) === value;
  }
  if (op === documentQueryOperators.in) {
    if (
      !Array.isArray(value) || value.length === 0 ||
      value.length > maximumQueryChoices
    ) {
      return yield* invalidQuery(
        `The value of an in condition is an array of 1 to ${maximumQueryChoices} values.`,
      );
    }
    const choices = new Set(yield* Effect.forEach(value, parseScalar));
    return (stored) => isScalar(stored) && choices.has(stored);
  }
  const scalar = yield* parseScalar(value);
  if (op === documentQueryOperators.contains) {
    return (stored) => Array.isArray(stored) && stored.includes(scalar);
  }
  return (stored) =>
    isScalar(stored) && typeRank(stored) === typeRank(scalar) &&
    comparisonTests[op](compareScalars(stored, scalar));
});

/** The comparison results that satisfy each operator. */
const comparisonTests = {
  eq: (comparison) => comparison === 0,
  gt: (comparison) => comparison > 0,
  gte: (comparison) => comparison >= 0,
  lt: (comparison) => comparison < 0,
  lte: (comparison) => comparison <= 0,
  ne: (comparison) => comparison !== 0,
} as const satisfies Readonly<Record<string, (comparison: number) => boolean>>;

const parseScalar = Effect.fnUntraced(function*(
  value: Schema.Json,
): Effect.fn.Return<Scalar, InvalidDocument> {
  if (
    !isScalar(value) || (Predicate.isNumber(value) && !Number.isFinite(value)) ||
    (Predicate.isString(value) && value.length > maximumQueryTextCharacters)
  ) {
    return yield* invalidQuery(
      `A condition compares with null, true, false, a number, or a text of at most ${maximumQueryTextCharacters} characters.`,
    );
  }
  return value;
});

/** Validate the keys that lead to one field of a document. */
export const parseField = Effect.fnUntraced(function*(
  field: readonly string[],
): Effect.fn.Return<void, InvalidDocument> {
  const [first = ""] = field;
  if (field.length === 0 || field.length > maximumQueryFieldKeys) {
    yield* invalidQuery(
      `A field is a list of 1 to ${maximumQueryFieldKeys} keys.`,
    );
  }
  if (field.some((key) => key.length === 0 || key.length > maximumFieldKeyCharacters)) {
    yield* invalidQuery(
      `A key of a field has 1 to ${maximumFieldKeyCharacters} characters.`,
    );
  }
  if (first.startsWith("$") && (field.length > 1 || !isRecordField(first))) {
    yield* invalidQuery(
      `A first key that starts with $ is one of ${Object.keys(recordFields).join(", ")}, alone.`,
    );
  }
});

const parseCursor = Effect.fnUntraced(function*(
  cursor: string,
  digest: string,
): Effect.fn.Return<DocumentPosition, InvalidDocument> {
  const content = cursor.length > maximumQueryCursorCharacters
    ? Option.none()
    : decodeCursor(Buffer.from(cursor, "base64url").toString("utf8"));
  if (Option.isNone(content) || content.value.query !== digest) {
    return yield* invalidQuery("The cursor does not belong to this query.");
  }
  return {id: content.value.id, key: content.value.key};
});

function encodeCursor({id, key}: DocumentPosition, digest: string): string {
  return Buffer.from(JSON.stringify({id, key, query: digest}), "utf8")
    .toString("base64url");
}

/** Detects a cursor of another query. It is not a protection against a forgery. */
function queryDigest(
  {artifactId, collection, scope}: DocumentQuerySource,
  {orderBy, where}: DocumentQuery,
): string {
  return createHash("sha256").update(JSON.stringify([
    artifactId,
    scope,
    collection,
    where.map(({field, op, value}) => [field, op, value]),
    orderBy === null ? null : [orderBy.field, orderBy.direction],
  ])).digest("base64url").slice(0, 22);
}

/** Read own members of objects only, so an array index is not a field. */
function fieldValue(
  document: ArtifactDocument,
  field: readonly string[],
): Schema.Json | undefined {
  const [first = ""] = field;
  if (isRecordField(first)) return recordFields[first](document);
  let value: Schema.Json | undefined = document.value;
  for (const key of field) {
    if (value === undefined || !isJsonObject(value) || !Object.hasOwn(value, key)) return undefined;
    value = value[key];
  }
  return value;
}

function isRecordField(key: string): key is keyof typeof recordFields {
  return Object.hasOwn(recordFields, key);
}

function isScalar(value: Schema.Json | undefined): value is Scalar {
  return value === null || Predicate.isBoolean(value) ||
    Predicate.isNumber(value) || Predicate.isString(value);
}

function orderKey(value: Schema.Json | undefined): Scalar | undefined {
  if (!isScalar(value)) return undefined;
  return Predicate.isString(value) ? value.slice(0, orderedTextCharacters) : value;
}

/** Documents without an order value come last in both directions. */
function comparePositions(
  left: DocumentPosition,
  right: DocumentPosition,
  direction: DocumentOrderDirection,
): number {
  if (left.key === undefined || right.key === undefined) {
    if (left.key !== right.key) return left.key === undefined ? 1 : -1;
  } else {
    const comparison = compareScalars(left.key, right.key);
    if (comparison !== 0) {
      return direction === documentOrderDirections.asc ? comparison : -comparison;
    }
  }
  return compareTexts(left.id, right.id);
}

/** Sort null, then false and true, then numbers, then texts. */
function compareScalars(left: Scalar, right: Scalar): number {
  if (Predicate.isString(left) && Predicate.isString(right)) {
    return compareTexts(left, right);
  }
  const rank = typeRank(left) - typeRank(right);
  return rank === 0 ? Number(left) - Number(right) : rank;
}

function typeRank(value: Scalar): number {
  if (value === null) return 0;
  if (Predicate.isBoolean(value)) return 1;
  return Predicate.isNumber(value) ? 2 : 3;
}

/**
 * Compare two texts by code point, which is also the order of their UTF-8
 * bytes. JavaScript compares UTF-16 units, where a character above U+FFFF comes
 * before U+E000.
 */
function compareTexts(left: string, right: string): number {
  const length = Math.min(left.length, right.length);
  for (let index = 0; index < length; index += 1) {
    const difference = codePointRank(left.charCodeAt(index)) -
      codePointRank(right.charCodeAt(index));
    if (difference !== 0) return difference;
  }
  return left.length - right.length;
}

function codePointRank(unit: number): number {
  return unit >= 0xD8_00 && unit <= 0xDF_FF ? unit + 0x1_00_00 : unit;
}

function invalidQuery(message: string): InvalidDocument {
  return new InvalidDocument({message});
}
