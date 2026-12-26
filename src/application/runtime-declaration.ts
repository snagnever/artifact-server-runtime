import {createHash} from "node:crypto";

import {Effect, Schema, SchemaIssue} from "effect";

import {
  type HashedRuntimeDeclaration,
  type RuntimeCollectionAccess,
  type RuntimeDeclaration,
  runtimeReadLevels,
  runtimeWriteLevels,
} from "../core/artifact-runtime.js";
import {InvalidRuntimeDeclaration} from "../core/errors.js";

/** The most shared collections one declaration can name. */
export const maximumRuntimeCollections = 50;

/** The names that shared and personal collections can have. */
export const runtimeCollectionName = /^[a-z][a-z0-9_-]{0,63}$/u;

const maximumReportedPathLength = 200;

const declarationSchema = Schema.Struct({
  data: Schema.Struct({
    collections: Schema.Record(
      Schema.String.check(Schema.isPattern(runtimeCollectionName)),
      Schema.Struct({
        read: Schema.Literals([
          runtimeReadLevels.public,
          runtimeReadLevels.member,
          runtimeReadLevels.manager,
        ]),
        write: Schema.Literals([
          runtimeWriteLevels.member,
          runtimeWriteLevels.author,
          runtimeWriteLevels.manager,
        ]),
      }),
    ),
    personal: Schema.optionalKey(Schema.Boolean),
  }),
  version: Schema.Literal(1),
});

const decodeDeclaration = Schema.decodeUnknownEffect(declarationSchema, {
  onExcessProperty: "error",
});
const formatIssue = SchemaIssue.makeFormatterStandardSchemaV1();

/**
 * Validate one runtime declaration and calculate its hash.
 *
 * The returned declaration states every default and has its collections in
 * name order, so equal declarations always have the same canonical JSON.
 */
export const parseRuntimeDeclaration = Effect.fn("parseRuntimeDeclaration")(
  function*(
    candidate: Schema.Json,
  ): Effect.fn.Return<HashedRuntimeDeclaration, InvalidRuntimeDeclaration> {
    const {data} = yield* decodeDeclaration(candidate).pipe(
      Effect.mapError(({issue}) => invalidDeclaration(issue)),
    );
    if (Object.keys(data.collections).length > maximumRuntimeCollections) {
      return yield* new InvalidRuntimeDeclaration({
        message:
          `A runtime declaration can have at most ${maximumRuntimeCollections} collections.`,
      });
    }
    const declaration = canonicalDeclaration(
      data.collections,
      data.personal ?? false,
    );
    return {
      declaration,
      declarationHash: createHash("sha256")
        .update(JSON.stringify(declaration))
        .digest("hex"),
    };
  },
);

/** Build the declaration with sorted keys at each level. */
function canonicalDeclaration(
  collections: Readonly<Record<string, RuntimeCollectionAccess>>,
  personal: boolean,
): RuntimeDeclaration {
  return {
    data: {
      collections: Object.fromEntries(
        Object.entries(collections)
          .toSorted(([left], [right]) => left < right ? -1 : 1)
          .map(([name, {read, write}]) => [name, {read, write}]),
      ),
      personal,
    },
    version: 1,
  };
}

function invalidDeclaration(issue: SchemaIssue.Issue): InvalidRuntimeDeclaration {
  const first = formatIssue(issue).issues.at(0);
  const path = (first?.path ?? []).map(String);
  const location = path.join(".").slice(0, maximumReportedPathLength);
  // A collection name that fails the pattern is reported as an excess property.
  const invalidName = path.length === 3 && path[1] === "collections" &&
    !runtimeCollectionName.test(path[2] ?? "");
  const reason = invalidName
    ? "A collection name must start with a lowercase letter and contain only lowercase letters, digits, \"_\", and \"-\", up to 64 characters"
    : first?.message ?? "Expected a runtime declaration";
  return new InvalidRuntimeDeclaration({
    message: location === ""
      ? `The runtime declaration is not valid: ${reason}.`
      : `The runtime declaration is not valid at ${location}: ${reason}.`,
  });
}
