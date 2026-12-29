import {createHash} from "node:crypto";

import {Effect, Predicate, Schema, SchemaIssue} from "effect";

import {
  declaredCapabilities,
  type HashedRuntimeDeclaration,
  type RuntimeCapabilities,
  type RuntimeCapabilityName,
  type RuntimeData,
  type RuntimeDeclaration,
  runtimeDeviceUses,
  runtimePanels,
  runtimeReadLevels,
  runtimeWriteLevels,
} from "../core/artifact-runtime.js";
import {
  collectionLevel,
  collectionNamePattern,
  declaredPathPattern,
} from "../core/collection-path.js";
import {type AuthorizationDenied, InvalidRuntimeDeclaration} from "../core/errors.js";
import type {Principal} from "../core/identity.js";
import type {AuthorizationOperations} from "./authorization.js";

/** The most shared collections one declaration can name. */
export const maximumRuntimeCollections = 50;

/** The most other artifacts whose files one declaration can name. */
export const maximumProjectFileArtifacts = 20;

/** The form of an artifact ID in a declaration. */
export const runtimeArtifactId = /^[A-Za-z0-9_-]{1,100}$/u;

/** The most topics of events that one declaration can name. */
export const maximumEventTopics = 20;

/** The form of a topic of events. */
export const eventTopicPattern = /^[a-z][a-z0-9_-]{0,63}$/u;

const maximumReportedPathLength = 200;

/** The capabilities that this server implements, in the order of the documentation. */
export const availableCapabilities = [
  "profile",
  "downloads",
  "interface",
  "device",
  "files",
  "comments",
  "publish",
  "projectFiles",
  "presence",
  "questions",
] as const satisfies readonly RuntimeCapabilityName[];

/** The capabilities that also work for a person without an account. */
export const publicViewerCapabilities: readonly RuntimeCapabilityName[] = [
  "downloads",
  "files",
];

/**
 * Whether the declaration has a part that the public viewer refuses, such as a
 * collection for members. A person gets it only in Review, after a sign-in.
 */
export function needsSignIn(declaration: RuntimeDeclaration | null): boolean {
  if (declaration === null) return false;
  const {files, ...capabilities} = declaredCapabilities(declaration);
  const areas = Object.values(declaration.data.collections);
  if (files !== undefined) areas.push(files);
  return declaration.data.personal
    || areas.some(({read, write}) =>
      read !== runtimeReadLevels.public || write !== runtimeWriteLevels.manager
    )
    // The viewer saves files, and it has no panel that a page can open.
    || Object.keys(capabilities).some((name) => name !== "downloads" && name !== "interface");
}

const collectionAccessSchema = Schema.Struct({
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
});

/** Version 1 has names only. Version 2 also has nested paths. */
const dataSchemaFor = (collectionPattern: RegExp) => Schema.Struct({
  collections: Schema.Record(
    Schema.String.check(Schema.isPattern(collectionPattern)),
    collectionAccessSchema,
  ),
  personal: Schema.optionalKey(Schema.Boolean),
});
const namedDataSchema = dataSchemaFor(collectionNamePattern);
const nestedDataSchema = dataSchemaFor(declaredPathPattern);
type DeclaredData = typeof nestedDataSchema.Type;

// An empty structure would accept each field.
const noSettings = Schema.Record(Schema.String, Schema.Never);

const capabilitiesSchema = Schema.Struct({
  device: Schema.optionalKey(Schema.Struct({
    use: Schema.NonEmptyArray(Schema.Literals([
      runtimeDeviceUses.camera,
      runtimeDeviceUses.microphone,
      runtimeDeviceUses.motion,
      runtimeDeviceUses.speech,
    ])),
  })),
  comments: Schema.optionalKey(noSettings),
  downloads: Schema.optionalKey(noSettings),
  files: Schema.optionalKey(collectionAccessSchema),
  interface: Schema.optionalKey(Schema.Struct({
    hide: Schema.optionalKey(Schema.Array(Schema.Literals([
      runtimePanels.comments,
      runtimePanels.people,
      runtimePanels.share,
    ]))),
  })),
  presence: Schema.optionalKey(Schema.Struct({
    agent: Schema.optionalKey(Schema.Boolean),
    topics: Schema.optionalKey(
      Schema.Array(Schema.String.check(Schema.isPattern(eventTopicPattern)))
        .check(Schema.isMaxLength(maximumEventTopics)),
    ),
  })),
  profile: Schema.optionalKey(Schema.Struct({
    email: Schema.optionalKey(Schema.Boolean),
  })),
  projectFiles: Schema.optionalKey(Schema.Struct({
    artifacts: Schema.NonEmptyArray(
      Schema.String.check(Schema.isPattern(runtimeArtifactId)),
    ).check(Schema.isMaxLength(maximumProjectFileArtifacts)),
  })),
  publish: Schema.optionalKey(noSettings),
  questions: Schema.optionalKey(noSettings),
});

const decodeVersion1 = Schema.decodeUnknownEffect(
  Schema.Struct({data: namedDataSchema, version: Schema.Literal(1)}),
  {onExcessProperty: "error"},
);
const decodeVersion2 = Schema.decodeUnknownEffect(
  Schema.Struct({
    capabilities: Schema.optionalKey(capabilitiesSchema),
    data: Schema.optionalKey(nestedDataSchema),
    version: Schema.Literal(2),
  }),
  {onExcessProperty: "error"},
);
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
    const isVersion2 = Predicate.hasProperty(candidate, "version") &&
      candidate.version === 2;
    const declaration = isVersion2
      ? canonicalVersion2(
        yield* decodeVersion2(candidate).pipe(
          Effect.mapError(invalidDeclaration(declaredPathPattern)),
        ),
      )
      : canonicalVersion1(
        yield* decodeVersion1(candidate).pipe(
          Effect.mapError(invalidDeclaration(collectionNamePattern)),
        ),
      );
    if (
      Object.keys(declaration.data.collections).length > maximumRuntimeCollections
    ) {
      return yield* new InvalidRuntimeDeclaration({
        message:
          `A runtime declaration can have at most ${maximumRuntimeCollections} collections.`,
      });
    }
    const overlap = findOverlap(Object.keys(declaration.data.collections));
    if (overlap !== null) {
      return yield* new InvalidRuntimeDeclaration({
        message:
          `The runtime declaration is not valid: "${overlap.path}" and "${overlap.earlier}" name the same collections.`,
      });
    }
    return {
      declaration,
      declarationHash: createHash("sha256")
        .update(JSON.stringify(declaration))
        .digest("hex"),
    };
  },
);

/**
 * Validate the declaration that a new artifact starts with. The creator owns
 * the artifact, so the creator needs only the right to manage artifacts.
 */
export const parseInitialRuntime = Effect.fn("parseInitialRuntime")(
  function*(
    authorization: Pick<AuthorizationOperations, "requireArtifactManagement">,
    principal: Principal,
    candidate: Schema.Json,
  ): Effect.fn.Return<
    HashedRuntimeDeclaration | null,
    AuthorizationDenied | InvalidRuntimeDeclaration
  > {
    if (candidate === null) return null;
    yield* authorization.requireArtifactManagement(principal);
    return yield* parseRuntimeDeclaration(candidate);
  },
);

/** Find two paths that differ only in the names between their braces. */
function findOverlap(
  paths: readonly string[],
): {readonly earlier: string; readonly path: string} | null {
  const levels = new Map<string, string>();
  for (const path of paths) {
    const level = collectionLevel(path);
    const earlier = levels.get(level);
    if (earlier !== undefined) return {earlier, path};
    levels.set(level, path);
  }
  return null;
}

/** Version 1 must keep this form, because each stored answer names its hash. */
function canonicalVersion1(
  {data}: {readonly data: DeclaredData},
): RuntimeDeclaration {
  return {data: canonicalData(data), version: 1};
}

function canonicalVersion2({capabilities, data}: {
  readonly capabilities?: typeof capabilitiesSchema.Type;
  readonly data?: DeclaredData;
}): RuntimeDeclaration {
  return {
    capabilities: canonicalCapabilities(capabilities ?? {}),
    data: canonicalData(data ?? {collections: {}}),
    version: 2,
  };
}

/** Build the data with sorted keys at each level. */
function canonicalData(
  {collections, personal}: DeclaredData,
): RuntimeData {
  return {
    collections: Object.fromEntries(
      Object.entries(collections)
        .toSorted(([left], [right]) => left < right ? -1 : 1)
        .map(([name, {read, write}]) => [name, {read, write}]),
    ),
    personal: personal ?? false,
  };
}

/** Build the capabilities with sorted keys and with each default. */
function canonicalCapabilities(
  {
    comments, device, downloads, files, interface: panels, presence, profile, projectFiles, publish,
    questions,
  }: typeof capabilitiesSchema.Type,
): RuntimeCapabilities {
  const capabilities: {
    -readonly [Name in RuntimeCapabilityName]?: Required<RuntimeCapabilities>[Name];
  } = {};
  if (comments !== undefined) capabilities.comments = {};
  if (device !== undefined) {
    capabilities.device = {use: [...new Set(device.use)].toSorted()};
  }
  if (downloads !== undefined) capabilities.downloads = {};
  if (files !== undefined) {
    capabilities.files = {read: files.read, write: files.write};
  }
  if (panels !== undefined) {
    capabilities.interface = {hide: [...new Set(panels.hide)].toSorted()};
  }
  if (presence !== undefined) {
    const topics = [...new Set(presence.topics)].toSorted();
    // Without messages to an agent, a declaration keeps the hash that people accepted.
    capabilities.presence = presence.agent === true ? {agent: true, topics} : {topics};
  }
  if (profile !== undefined) {
    capabilities.profile = {email: profile.email ?? false};
  }
  if (projectFiles !== undefined) {
    capabilities.projectFiles = {
      artifacts: [...new Set(projectFiles.artifacts)].toSorted(),
    };
  }
  if (publish !== undefined) capabilities.publish = {};
  if (questions !== undefined) capabilities.questions = {};
  return capabilities;
}

const invalidDeclaration = (collectionPattern: RegExp) => (
  {issue}: {readonly issue: SchemaIssue.Issue},
): InvalidRuntimeDeclaration => {
  const first = formatIssue(issue).issues.at(0);
  const path = (first?.path ?? []).map(String);
  const location = path.join(".").slice(0, maximumReportedPathLength);
  // A collection name that fails the pattern is reported as an excess property.
  const invalidName = path.length === 3 && path[1] === "collections" &&
    !collectionPattern.test(path[2] ?? "");
  const nestedInVersion1 = invalidName && declaredPathPattern.test(path[2] ?? "");
  const [section, capability = ""] = path;
  const unknownCapability = section === "capabilities" && path.length === 2 &&
    !availableCapabilities.some((name) => name === capability);
  const reason = section === "capabilities" && path.length === 1
    ? "Only version 2 can name capabilities"
    : unknownCapability
    ? `This server does not have this capability. It has: ${availableCapabilities.join(", ")}`
    : nestedInVersion1
    ? "Only version 2 can name nested collections"
    : invalidName
    ? "A collection name must start with a lowercase letter and contain only lowercase letters, digits, \"_\", and \"-\", up to 64 characters. A nested path in version 2 has 2 or 3 names with a name in braces between them, such as \"boards/{board}/cards\""
    : first?.message ?? "Expected a runtime declaration";
  return new InvalidRuntimeDeclaration({
    message: location === ""
      ? `The runtime declaration is not valid: ${reason}.`
      : `The runtime declaration is not valid at ${location}: ${reason}.`,
  });
};
