import {z} from "zod";

import {ArtifactDataService} from "../application/artifact-data.js";
import {
  dataRoles,
  documentReach,
} from "../core/artifact-data.js";
import {
  runtimeReadLevels,
  runtimeWriteLevels,
} from "../core/artifact-runtime.js";
import {
  artifactIdSchema,
  optionalProjectIdSchema,
  selectableRoleSchema,
} from "./artifact-tool-schemas.js";
import type {ToolGroupContext} from "./tool-group.js";
import {readOnlyAnnotations, toolResult} from "./tool-results.js";

const artifactTargetSchema = z.object({
  artifactId: artifactIdSchema,
  projectId: optionalProjectIdSchema,
});
const reachSchema = z.enum(documentReach).describe(
  "any: every document. own: a new document, and documents that the caller created. none: no document.",
);
const documentAccessSchema = z.object({
  delete: reachSchema,
  read: z.boolean(),
  write: reachSchema,
}).strict();
const roleSchema = z.enum(dataRoles);
const usageFields = {
  documentBytes: z.number().int().nonnegative(),
  documentCount: z.number().int().nonnegative(),
};
const usageSchema = z.object(usageFields).strict();

/** Register the tools that describe the access of the caller to documents. */
export function registerArtifactDataTools(context: ToolGroupContext): void {
  const {principal} = context;

  context.register(
    "data_rules",
    {
      title: "Show the document rules of an artifact",
      description:
        "Return the access levels of each declared collection, and what you can do in it. Use it after DATA_ACCESS_DENIED or RUNTIME_NOT_DECLARED, and before you write to an artifact of another person. With asRole, it shows what a member or a person without an account can do. The role public needs a public link: without one, the call answers ARTIFACT_NOT_FOUND, because such a person cannot open the artifact. artifact_set_runtime changes the rules.",
      inputSchema: artifactTargetSchema.extend({
        asRole: selectableRoleSchema,
      }).strict(),
      outputSchema: z.object({
        personal: documentAccessSchema.nullable().describe(
          "Your own personal area, or null if you have none in this artifact.",
        ),
        role: roleSchema,
        shared: z.array(z.object({
          collection: z.string().describe(
            "The declared path. Replace each name in braces with the ID of a document.",
          ),
          levels: z.object({
            read: z.enum(runtimeReadLevels),
            write: z.enum(runtimeWriteLevels),
          }).strict(),
          you: documentAccessSchema,
        }).strict()),
      }).strict(),
      annotations: readOnlyAnnotations,
    },
    (input) => toolResult(() =>
      context.run(ArtifactDataService.use((data) =>
        data.describeRules({...input, principal})
      ))
    ),
  );

  context.register(
    "data_usage",
    {
      title: "Measure the documents of an artifact",
      description:
        "Return the size and the number of documents of each shared collection that you can read, the totals, and every limit for documents. Use it after DATA_QUOTA_EXCEEDED, and before you write many documents.",
      inputSchema: artifactTargetSchema.strict(),
      outputSchema: z.object({
        limits: z.object({
          artifactBytes: z.number(),
          artifactDocuments: z.number(),
          documentBytes: z.number(),
          installationBytes: z.number(),
          writesPerMinute: z.number(),
          fileBytes: z.number(),
          files: z.number(),
          filesBytes: z.number(),
        }).strict().describe(
          "artifactBytes, artifactDocuments, and documentBytes limit one artifact and one document. installationBytes limits the documents of all artifacts together, and no tool shows how much of it is in use. writesPerMinute limits your writes in this artifact, and each entry of data_batch is one write. fileBytes limits one uploaded file; files and filesBytes limit the number and the total size of the uploaded files of this artifact.",
        ),
        personal: usageSchema.describe("The personal areas of all people together."),
        shared: z.array(z.object({
          collection: z.string().describe(
            "The declared path. A nested path gives the total of all its collections.",
          ),
          declared: z.boolean().describe(
            "False if the declaration no longer names the collection. Only a manager can read and delete these documents.",
          ),
          ...usageFields,
        }).strict()),
        total: usageSchema.describe(
          "All documents of the artifact, also those that you cannot read.",
        ),
      }).strict(),
      annotations: readOnlyAnnotations,
    },
    (input) => toolResult(() =>
      context.run(ArtifactDataService.use((data) =>
        data.describeUsage({...input, asRole: null, principal})
      ))
    ),
  );

  context.register(
    "data_whoami",
    {
      title: "Show who you are for an artifact",
      description:
        "Return your role for the documents of an artifact, and your visitor ID. The visitor ID is the author of the documents that you create. It is different in each artifact, and it is null before your first write. In a page, whoami() gives a signed-in person the ID at once.",
      inputSchema: artifactTargetSchema.strict(),
      outputSchema: z.object({
        role: roleSchema,
        visitorId: z.string().nullable(),
      }).strict(),
      annotations: readOnlyAnnotations,
    },
    (input) => toolResult(() =>
      context.run(ArtifactDataService.use((data) =>
        data.identifyCaller({...input, asRole: null, principal})
      ))
    ),
  );
}
