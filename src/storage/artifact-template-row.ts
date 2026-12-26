import {z} from "zod";

/** The description of one template. */
export const templateRowSchema = z.object({description: z.string()});

/** One listed template of every database. */
export const listedTemplateRowSchema = z.object({
  artifactId: z.string(),
  currentVersionId: z.string(),
  description: z.string(),
  name: z.string(),
  projectId: z.string(),
});

/** The template version that an artifact was created from. */
export const templateOriginRowSchema = z.object({
  artifactId: z.string(),
  projectId: z.string(),
  versionId: z.string(),
});
