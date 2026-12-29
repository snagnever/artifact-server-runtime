import {z} from "zod";

import {
  ArtifactTextService,
  type TextPublicationTarget,
} from "../application/artifact-text.js";
import {artifactIcons} from "../core/artifact-icon.js";
import {InvalidFileInput} from "../core/errors.js";
import {defaultReviewMode} from "../core/model.js";
import {
  maximumEditableFileBytes,
  maximumTextEdits,
  maximumTextPublicationBytes,
  maximumTextPublicationFiles,
} from "../core/publishing-limits.js";
import {iconInputSchema} from "./artifact-icon-tool.js";
import {
  artifactIdSchema,
  expectedVersionSchema,
  filePathSchema,
  optionalProjectIdSchema,
  publicationSummary,
  publishedVersionProjection,
  publishedVersionSchema,
  retryKeySchema,
  tagSchema,
} from "./artifact-tool-schemas.js";
import {withPageCheck} from "./page-check-step.js";
import {initialRuntimeSchema} from "./runtime-declaration-schema.js";
import type {ToolGroupContext} from "./tool-group.js";
import {idempotentWriteAnnotations, toolResult} from "./tool-results.js";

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

/** One text file that an agent sends in full. */
export const textFileSchema = z.object({
  mediaType: z.string().trim().min(1).max(200).nullable().default(null)
    .describe("By default, the media type of the file extension."),
  path: filePathSchema,
  text: z.string(),
}).strict();

/** Register the MCP tools that publish and edit file text (decision 0039). */
export function registerArtifactTextTools(context: ToolGroupContext): void {
  const {applicationUrl, contentDomain, principal} = context;

  context.register(
    "artifact_publish_text",
    {
      title: "Publish text files",
      description:
        "Publish small text files, such as an HTML page that you wrote, in one call. Without artifactId, the call creates an artifact and needs name. Each account of the installation can open a new artifact. If it must stay private, use artifact_create_upload and artifact_commit_upload with accessSetting restricted, so that nobody else sees it first. With artifactId and expectedCurrentVersionId, it creates a new version that keeps each file that you do not name. Use artifact_create_upload for a file that already exists on disk, for a binary file, and for more than 1 MiB of text. Never send base64. In Review, a page cannot submit a form element: use a button with type=button and its click event. Returns a review URL that always opens the current version; give that URL to the user first. A retry with the same idempotency key and input returns the original result.",
      inputSchema: z.object({
        artifactId: artifactIdSchema.nullable().default(null),
        entryPath: filePathSchema.nullable().default(null).describe(
          "The file that opens first. By default, a new version keeps the entry file, and a new artifact uses index.html or its only file.",
        ),
        expectedCurrentVersionId: expectedVersionSchema.nullable().default(null)
          .describe("Required with artifactId: the current version ID from artifact_get."),
        files: z.array(textFileSchema).min(1).max(maximumTextPublicationFiles).describe(
          `In the head of an HTML page, <meta name="artifact-icon" content="..."> selects the icon that people see in the list. Use the name nearest to the subject: ${artifactIcons.join(", ")}.`,
        ),
        icon: iconInputSchema.default(null),
        idempotencyKey: retryKeySchema,
        keepOtherFiles: z.boolean().default(true).describe(
          "Only with artifactId: keep each file of the current version that the call does not name.",
        ),
        name: z.string().min(1).max(200).nullable().default(null).describe(
          "The name of a new artifact. A new version cannot change it.",
        ),
        projectId: optionalProjectIdSchema,
        remove: z.array(filePathSchema).max(maximumTextPublicationFiles).default([])
          .describe("Only with artifactId: files that the new version does not keep."),
        reviewMode: z.enum(["annotate", "interact"]).nullable().default(null)
          .describe(
            "Only for a new artifact. The default is interact: the page is ready for use. Use annotate only when the user wants a click on the page to start a comment.",
          ),
        routingMode: z.enum(["static", "spa"]).nullable().default(null).describe(
          "Use spa for a page that handles its own paths. By default, a new version keeps the mode, and a new artifact uses static.",
        ),
        runtime: initialRuntimeSchema,
        tags: z.array(tagSchema).max(20).nullable().default(null).describe(
          "Only for a new artifact.",
        ),
      }).strict(),
      outputSchema: publishedVersionSchema,
      annotations: idempotentWriteAnnotations,
    },
    (input) => toolResult(async () => {
      const target = textPublicationTarget(input);
      return withPageCheck(publishedVersionProjection(
        applicationUrl,
        contentDomain,
        await context.run(ArtifactTextService.use((texts) =>
          texts.publishText({
            entryPath: input.entryPath,
            files: input.files,
            icon: input.icon,
            idempotencyKey: input.idempotencyKey,
            principal,
            projectId: input.projectId,
            routingMode: input.routingMode,
            source: "agent",
            target,
          })
        )),
        input.runtime !== null,
      ), "publish");
    }, publicationSummary),
  );

  context.register(
    "artifact_edit_text",
    {
      title: "Edit a text file",
      description:
        "Change exact passages of one text file of the current version and publish the result as a new version. Read the file with artifact_read_file first, unless you know its exact text. Each oldText must occur exactly once in the file, so include enough text around the change. The edits apply in order, and each one sees the result of the edits before it. An empty newText deletes the passage. If one edit fails, nothing changes. All other files and bytes stay the same, and the name of the artifact does not change.",
      inputSchema: z.object({
        artifactId: artifactIdSchema,
        edits: z.array(z.object({
          newText: z.string(),
          oldText: z.string().min(1),
        }).strict()).min(1).max(maximumTextEdits),
        expectedCurrentVersionId: expectedVersionSchema,
        idempotencyKey: retryKeySchema,
        path: filePathSchema,
        projectId: optionalProjectIdSchema,
      }).strict(),
      outputSchema: publishedVersionSchema,
      annotations: idempotentWriteAnnotations,
    },
    (input) => toolResult(async () =>
      withPageCheck(publishedVersionProjection(
        applicationUrl,
        contentDomain,
        await context.run(ArtifactTextService.use((texts) =>
          texts.editText({...input, principal})
        )),
      ), "edit"), publicationSummary),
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
  readonly runtime: z.infer<typeof initialRuntimeSchema>;
  readonly tags: readonly string[] | null;
}

function textPublicationTarget(fields: TextTargetFields): TextPublicationTarget {
  if (fields.artifactId === null) {
    if (fields.expectedCurrentVersionId !== null || fields.remove.length > 0) {
      throw new InvalidFileInput({
        message: "expectedCurrentVersionId and remove need artifactId.",
      });
    }
    if (fields.name === null) {
      throw new InvalidFileInput({
        message: "A new artifact needs name. Send artifactId to publish a new version.",
      });
    }
    return {
      kind: "new_artifact",
      name: fields.name,
      reviewMode: fields.reviewMode ?? defaultReviewMode,
      runtime: fields.runtime,
      tags: fields.tags ?? [],
    };
  }
  if (fields.expectedCurrentVersionId === null) {
    throw new InvalidFileInput({
      message:
        "artifactId needs expectedCurrentVersionId. Read the current version ID with artifact_get.",
    });
  }
  if (fields.name !== null || fields.reviewMode !== null || fields.tags !== null) {
    throw new InvalidFileInput({
      message:
        "name, reviewMode, and tags are only for a new artifact. A new version keeps them.",
    });
  }
  if (fields.runtime !== null) {
    throw new InvalidFileInput({
      message:
        "runtime is only for a new artifact. A new version keeps the declaration, and artifact_set_runtime changes it.",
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
