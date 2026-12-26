import type {
  RegisteredTool,
  StandardSchemaWithJSON,
  ToolAnnotations,
  ToolCallback,
} from "@modelcontextprotocol/server";
import type {Effect} from "effect";
import {z} from "zod";

import type {ApplicationServices} from "../application/application-runtime.js";
import {
  ArtifactTextService,
  type TextPublicationTarget,
} from "../application/artifact-text.js";
import {InvalidTextInput} from "../core/errors.js";
import type {Principal} from "../core/identity.js";
import {
  maximumEditableFileBytes,
  maximumTextEdits,
  maximumTextPublicationBytes,
  maximumTextPublicationFiles,
} from "../core/publishing-limits.js";
import {
  artifactIdSchema,
  expectedVersionSchema,
  idempotencyKeySchema,
  optionalProjectIdSchema,
  publicationSummary,
  publishedVersionProjection,
  publishedVersionSchema,
  tagSchema,
} from "./artifact-tool-schemas.js";
import {idempotentWriteAnnotations, toolResult} from "./tool-results.js";

/** What a group of tools needs from the MCP server that registers it. */
export interface ToolGroupContext {
  readonly applicationUrl: URL;
  readonly contentDomain: string;
  readonly principal: Principal;
  readonly register: <
    InputArgs extends StandardSchemaWithJSON | undefined = undefined,
  >(
    name: string,
    config: {
      title?: string;
      description?: string;
      inputSchema?: InputArgs;
      outputSchema?: StandardSchemaWithJSON;
      annotations?: ToolAnnotations;
    },
    callback: ToolCallback<InputArgs>,
  ) => RegisteredTool;
  readonly run: <Value, Failure>(
    effect: Effect.Effect<Value, Failure, ApplicationServices>,
  ) => Promise<Value>;
}

/** The limits of the text tools in the answer of artifact_capabilities. */
export const textFileCapability = {
  schema: z.object({
    maximumEditableFileBytes: z.number(),
    maximumEdits: z.number(),
    maximumFiles: z.number(),
    maximumTotalBytes: z.number(),
    tools: z.array(z.string()),
  }).strict(),
  value: {
    maximumEditableFileBytes,
    maximumEdits: maximumTextEdits,
    maximumFiles: maximumTextPublicationFiles,
    maximumTotalBytes: maximumTextPublicationBytes,
    tools: ["artifact_publish_text", "artifact_edit_text"],
  },
};

const pathSchema = z.string().min(1).max(1_024).describe(
  "A relative path with \"/\" separators, such as assets/site.css.",
);
const retryKeySchema = idempotencyKeySchema.describe(
  "A new unique value of 16 to 200 characters for each operation. Repeat it only to retry the same input.",
);

/** Register the only two MCP tools that accept file text (decision 0039). */
export function registerArtifactTextTools(context: ToolGroupContext): void {
  const {applicationUrl, contentDomain, principal} = context;

  context.register(
    "artifact_publish_text",
    {
      title: "Publish text files",
      description:
        "Publish small text files, such as an HTML page that you wrote, in one call. Without artifactId, the call creates an artifact and needs name. With artifactId and expectedCurrentVersionId, it creates a new version that keeps each file that you do not name. Use artifact_create_upload for a file that already exists on disk, for a binary file, and for more than 1 MiB of text. Never send base64. In Review, a page cannot submit a form element: use a button with type=button and its click event. Returns a review URL for the exact version; give that URL to the user first. A retry with the same idempotency key and input returns the original result.",
      inputSchema: z.object({
        artifactId: artifactIdSchema.nullable().default(null),
        entryPath: pathSchema.nullable().default(null).describe(
          "The file that opens first. By default, a new version keeps the entry file, and a new artifact uses index.html or its only file.",
        ),
        expectedCurrentVersionId: expectedVersionSchema.nullable().default(null)
          .describe("Required with artifactId: the current version ID from artifact_get."),
        files: z.array(z.object({
          mediaType: z.string().trim().min(1).max(200).nullable().default(null)
            .describe("By default, the media type of the file extension."),
          path: pathSchema,
          text: z.string(),
        }).strict()).min(1).max(maximumTextPublicationFiles),
        idempotencyKey: retryKeySchema,
        keepOtherFiles: z.boolean().default(true).describe(
          "Only with artifactId: keep each file of the current version that the call does not name.",
        ),
        name: z.string().min(1).max(200).nullable().default(null).describe(
          "The name of a new artifact. A new version cannot change it.",
        ),
        projectId: optionalProjectIdSchema,
        remove: z.array(pathSchema).max(maximumTextPublicationFiles).default([])
          .describe("Only with artifactId: files that the new version does not keep."),
        reviewMode: z.enum(["annotate", "interact"]).nullable().default(null)
          .describe(
            "Only for a new artifact. Use interact for a page with controls. The default is annotate.",
          ),
        routingMode: z.enum(["static", "spa"]).nullable().default(null).describe(
          "Use spa for a page that handles its own paths. By default, a new version keeps the mode, and a new artifact uses static.",
        ),
        tags: z.array(tagSchema).max(20).nullable().default(null).describe(
          "Only for a new artifact.",
        ),
      }).strict(),
      outputSchema: publishedVersionSchema,
      annotations: idempotentWriteAnnotations,
    },
    (input) => toolResult(async () => {
      const target = textPublicationTarget(input);
      return publishedVersionProjection(
        applicationUrl,
        contentDomain,
        await context.run(ArtifactTextService.use((texts) =>
          texts.publishText({
            entryPath: input.entryPath,
            files: input.files,
            idempotencyKey: input.idempotencyKey,
            principal,
            projectId: input.projectId,
            routingMode: input.routingMode,
            target,
          })
        )),
      );
    }, publicationSummary),
  );

  context.register(
    "artifact_edit_text",
    {
      title: "Edit a text file",
      description:
        "Change exact passages of one text file of the current version and publish the result as a new version. Each oldText must occur exactly once in the file, so include enough text around the change. The edits apply in order, and each one sees the result of the edits before it. An empty newText deletes the passage. If one edit fails, nothing changes. All other files and bytes stay the same.",
      inputSchema: z.object({
        artifactId: artifactIdSchema,
        edits: z.array(z.object({
          newText: z.string(),
          oldText: z.string().min(1),
        }).strict()).min(1).max(maximumTextEdits),
        expectedCurrentVersionId: expectedVersionSchema,
        idempotencyKey: retryKeySchema,
        path: pathSchema,
        projectId: optionalProjectIdSchema,
      }).strict(),
      outputSchema: publishedVersionSchema,
      annotations: idempotentWriteAnnotations,
    },
    (input) => toolResult(async () =>
      publishedVersionProjection(
        applicationUrl,
        contentDomain,
        await context.run(ArtifactTextService.use((texts) =>
          texts.editText({...input, principal})
        )),
      ), publicationSummary),
  );
}

/** The fields of artifact_publish_text that select its target. */
interface TextTargetFields {
  readonly artifactId: string | null;
  readonly expectedCurrentVersionId: string | null;
  readonly keepOtherFiles: boolean;
  readonly name: string | null;
  readonly remove: readonly string[];
  readonly reviewMode: "annotate" | "interact" | null;
  readonly tags: readonly string[] | null;
}

function textPublicationTarget(fields: TextTargetFields): TextPublicationTarget {
  if (fields.artifactId === null) {
    if (fields.expectedCurrentVersionId !== null || fields.remove.length > 0) {
      throw new InvalidTextInput({
        message: "expectedCurrentVersionId and remove need artifactId.",
      });
    }
    if (fields.name === null) {
      throw new InvalidTextInput({
        message: "A new artifact needs name. Send artifactId to publish a new version.",
      });
    }
    return {
      kind: "new_artifact",
      name: fields.name,
      reviewMode: fields.reviewMode ?? "annotate",
      tags: fields.tags ?? [],
    };
  }
  if (fields.expectedCurrentVersionId === null) {
    throw new InvalidTextInput({
      message:
        "artifactId needs expectedCurrentVersionId. Read the current version ID with artifact_get.",
    });
  }
  if (fields.name !== null || fields.reviewMode !== null || fields.tags !== null) {
    throw new InvalidTextInput({
      message:
        "name, reviewMode, and tags are only for a new artifact. A new version keeps them.",
    });
  }
  return {
    artifactId: fields.artifactId,
    expectedCurrentVersionId: fields.expectedCurrentVersionId,
    keepOtherFiles: fields.keepOtherFiles,
    kind: "new_version",
    remove: fields.remove,
  };
}
