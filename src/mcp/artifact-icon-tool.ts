import {z} from "zod";

import {ArtifactLibraryService} from "../application/artifact-library.js";
import {artifactIcons} from "../core/artifact-icon.js";
import {
  type ArtifactPicture,
  iconElements,
  maximumDrawnIconCharacters,
} from "../core/drawn-icon.js";
import {artifactIdSchema, optionalProjectIdSchema} from "./artifact-tool-schemas.js";
import type {ToolGroupContext} from "./tool-group.js";
import {idempotentWriteAnnotations, toolResult} from "./tool-results.js";

/** The icon that an agent chooses for an artifact. The application checks the complete value. */
export const iconInputSchema = z.string().trim().min(1).max(maximumDrawnIconCharacters).nullable()
  .describe([
    "The icon of the artifact in the list. Send a name of the list in artifact_guide, such as receipt. If no name fits the subject, draw an icon as an SVG.",
    `The SVG is <svg viewBox="0 0 24 24"> with only these elements: ${iconElements.join(", ")}. It has no group, style, transform, text, or color.`,
    "Review draws each shape as a line with no fill, in the color of the row. For a solid shape, put fill=\"currentColor\" stroke=\"none\" on it.",
    "Draw one simple object that a person recognizes at 24 pixels, and keep it between 2 and 22.",
  ].join(" "));

/** The icon of a listed artifact, where drawing is an SVG that an agent sent. */
export const listedIconSchema = z.enum([...artifactIcons, "drawing"]).nullable();

/** Name the icon of a listed artifact without its SVG, which would make a list long. */
export function listedIcon(icon: ArtifactPicture | null): z.infer<typeof listedIconSchema> {
  if (icon === null) return null;
  return icon.kind === "name" ? icon.name : "drawing";
}

/** Register the MCP tool that chooses the icon of a published artifact. */
export function registerArtifactIconTool(context: ToolGroupContext): void {
  const {principal} = context;

  context.register(
    "artifact_set_icon",
    {
      title: "Choose the icon of an artifact",
      description:
        "Choose the icon that people see for an artifact in the list, without a new version. Use it for a Markdown document, for another file, and for an artifact that has only a letter. This icon goes before the artifact-icon of the page and stays for later versions. Send icon null to remove it: the list then shows the icon of the page, or the first letter of the name. artifact_publish_text and artifact_commit_upload also accept icon.",
      inputSchema: z.object({
        artifactId: artifactIdSchema,
        icon: iconInputSchema,
        projectId: optionalProjectIdSchema,
      }).strict(),
      outputSchema: z.object({
        artifactId: z.string(),
        icon: listedIconSchema,
      }).strict(),
      annotations: idempotentWriteAnnotations,
    },
    (input) => toolResult(async () => ({
      artifactId: input.artifactId,
      icon: listedIcon(await context.run(ArtifactLibraryService.use((library) =>
        library.setIcon({...input, principal})
      ))),
    })),
  );
}
