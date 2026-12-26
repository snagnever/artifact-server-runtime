import {Effect, Predicate, type Schema} from "effect";

import type {DocumentValue} from "../core/artifact-data.js";
import {collectionPathPattern, documentIdPattern} from "../core/collection-path.js";
import {InvalidDocument} from "../core/errors.js";

/** The deepest nesting of objects and arrays in one document. */
export const maximumDocumentDepth = 32;

/** Validate the name or the nested path of a collection that a request selects. */
export const parseCollectionPath = Effect.fnUntraced(
  function*(candidate: string): Effect.fn.Return<string, InvalidDocument> {
    if (!collectionPathPattern.test(candidate)) {
      return yield* new InvalidDocument({
        message:
          "A collection name must start with a lowercase letter and contain only lowercase letters, digits, \"_\", and \"-\", up to 64 characters. A nested collection has 2 or 3 names with a document ID between them, such as \"boards/roadmap/cards\".",
      });
    }
    return candidate;
  },
);

/** Validate the ID of a document that a request selects. */
export const parseDocumentId = Effect.fnUntraced(
  function*(candidate: string): Effect.fn.Return<string, InvalidDocument> {
    if (!documentIdPattern.test(candidate)) {
      return yield* new InvalidDocument({
        message:
          "A document ID must start with a letter or a digit and contain only letters, digits, \".\", \"_\", \":\", \"@\", and \"-\", up to 128 characters.",
      });
    }
    return candidate;
  },
);

/** Validate the value of a write. A merge patch follows the same rules. */
export const parseDocumentValue = Effect.fnUntraced(
  function*(candidate: Schema.Json): Effect.fn.Return<DocumentValue, InvalidDocument> {
    if (!isJsonObject(candidate)) {
      return yield* new InvalidDocument({
        message: "The value of a document must be a JSON object.",
      });
    }
    if (isDeeperThan(candidate, maximumDocumentDepth)) {
      return yield* new InvalidDocument({
        message: `A document can have at most ${maximumDocumentDepth} nested levels.`,
      });
    }
    return candidate;
  },
);

/**
 * Apply a JSON Merge Patch (RFC 7396) to a document.
 *
 * The result is never deeper than the deeper one of the two inputs. The
 * function reads and writes own properties only, so a `__proto__` member stays
 * ordinary data.
 */
export function mergeDocumentValue(
  current: DocumentValue,
  patch: DocumentValue,
): DocumentValue {
  const merged = new Map(Object.entries(current));
  for (const [name, change] of Object.entries(patch)) {
    if (change === null) {
      merged.delete(name);
    } else if (isJsonObject(change)) {
      const previous = merged.get(name);
      merged.set(
        name,
        mergeDocumentValue(
          previous !== undefined && isJsonObject(previous) ? previous : {},
          change,
        ),
      );
    } else {
      merged.set(name, change);
    }
  }
  return Object.fromEntries(merged);
}

/** Tell an object from an array and from each other JSON value. */
export function isJsonObject(value: Schema.Json): value is DocumentValue {
  return Predicate.isObject(value);
}

/** Stops at the limit, so a very deep value cannot exhaust the stack. */
function isDeeperThan(value: Schema.Json, levels: number): boolean {
  const members = Array.isArray(value)
    ? value
    : isJsonObject(value) ? Object.values(value) : null;
  if (members === null) return false;
  return levels === 0 ||
    members.some((member) => isDeeperThan(member, levels - 1));
}
