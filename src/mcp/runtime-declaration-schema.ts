import {z} from "zod";

import {
  eventTopicPattern,
  maximumEventTopics,
  maximumProjectFileArtifacts,
  maximumRuntimeCollections,
  runtimeArtifactId,
} from "../application/runtime-declaration.js";
import {
  runtimeDeviceUses,
  runtimePanels,
  runtimeReadLevels,
  runtimeWriteLevels,
} from "../core/artifact-runtime.js";

const runtimeCollectionSchema = z.object({
  read: z.enum(runtimeReadLevels).describe(
    "Who can read the documents or the files: anyone who can open the artifact (public), any signed-in reader (member), or the artifact's managers, which are its owner and administrators (manager).",
  ),
  write: z.enum(runtimeWriteLevels).describe(
    "Who can write documents, or upload and delete files: any signed-in reader (member), any signed-in reader but only for the documents and files that they created (author; a manager can delete but not change the ones of other people), or the artifact's managers (manager).",
  ),
}).strict();
const runtimeDataSchema = z.object({
  collections: z.record(z.string(), runtimeCollectionSchema).describe(
    `At most ${maximumRuntimeCollections} shared collections by name. A name starts with a lowercase letter and has up to 64 lowercase letters, digits, "_", and "-". Version 2 also accepts a nested path of 2 or 3 names with a name in braces between them, such as boards/{board}/cards. The braces match the ID of each document. A rule does not apply to the paths below it.`,
  ),
  personal: z.boolean().exactOptional().describe(
    "Whether each signed-in reader has a personal area. The default is false.",
  ),
}).strict();
const runtimeCapabilitiesSchema = z.object({
  device: z.object({
    use: z.array(z.enum(runtimeDeviceUses)).min(1).max(4).describe(
      "The functions that the page uses: camera for photos, microphone for recordings, speech for text from speech, and motion for movement.",
    ),
  }).strict().exactOptional().describe(
    "Review uses the device for the page, and the page gets only the results that the person accepted.",
  ),
  publish: z.object({}).strict().exactOptional().describe(
    "The page publishes a new version of its own artifact, and the person accepts each change in Review.",
  ),
  questions: z.object({}).strict().exactOptional().describe(
    "The page asks an agent of the person a question and gets the answer. The person confirms each question and selects the agent.",
  ),
  projectFiles: z.object({
    artifacts: z.array(z.string().regex(runtimeArtifactId))
      .min(1).max(maximumProjectFileArtifacts).describe(
        "The IDs of the other artifacts. They must be in the same project.",
      ),
  }).strict().exactOptional().describe(
    "The page reads the files of the current versions of these artifacts. Each person reads only the artifacts that the person can open.",
  ),
  comments: z.object({}).strict().exactOptional().describe(
    "The page opens the comment field of Review or proposes a comment, and the person posts each one. The page cannot read comments.",
  ),
  downloads: z.object({}).strict().exactOptional().describe(
    "The page offers files, and the person confirms each one before Review saves it.",
  ),
  files: runtimeCollectionSchema.exactOptional().describe(
    "The artifact keeps uploaded files, such as photos, outside its versions. read and write have the same levels as a collection, for files instead of documents.",
  ),
  interface: z.object({
    hide: z.array(z.enum(runtimePanels)).max(3).exactOptional().describe(
      "The panels whose Review buttons are hidden, because the page draws its own. The person can show them again. The default is an empty list.",
    ),
  }).strict().exactOptional().describe(
    "The page opens the share, comments, and people panels of Review.",
  ),
  presence: z.object({
    agent: z.boolean().exactOptional().describe(
      "Whether the page can also propose a message that the person sends to an agent. The default is false.",
    ),
    topics: z.array(z.string().regex(eventTopicPattern)).max(maximumEventTopics).exactOptional()
      .describe("The names of the events that the page sends, for example [\"cursor\"]. The default is an empty list."),
  }).strict().exactOptional().describe(
    "The open pages of the artifact show who has the page open and exchange temporary events.",
  ),
  profile: z.object({
    email: z.boolean().exactOptional().describe(
      "Whether Review also asks each person for the email address. The default is false.",
    ),
  }).strict().exactOptional().describe(
    "The page gets the name and the role of the person, and finds the names of other people who accepted the declaration.",
  ),
}).strict();
/** The declaration of an artifact, as an agent sends it. */
export const runtimeDeclarationSchema = z.discriminatedUnion("version", [
  z.object({
    data: runtimeDataSchema,
    version: z.literal(1).describe("Version 1 has data only. Use version 2 to name capabilities."),
  }).strict(),
  z.object({
    capabilities: runtimeCapabilitiesSchema.exactOptional().describe(
      "The capabilities that the page uses. Name only the ones that it needs, because Review lists each one to each person. artifact_capabilities describes them in artifactRuntime.capabilities.",
    ),
    data: runtimeDataSchema.exactOptional(),
    version: z.literal(2),
  }).strict(),
]);
/** The declaration of an artifact in a result. */
export const runtimeProjectionSchema = z.object({
  declaration: runtimeDeclarationSchema.nullable(),
  declarationHash: z.string().nullable(),
}).strict();

/** The declaration that a new artifact starts with. */
export const initialRuntimeSchema = runtimeDeclarationSchema.nullable()
  .default(null).describe(
    "Only for a new artifact with shared data or page capabilities: the declaration of artifact_set_runtime. The artifact then has it from its first version, so do not call artifact_set_runtime. A new version keeps the declaration.",
  );
