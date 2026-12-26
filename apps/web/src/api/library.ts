import {z} from "zod";

const folderSchema = z.object({
  createdAt: z.string(),
  id: z.string(),
  name: z.string(),
  projectId: z.string(),
});

/** One folder of a project, with the artifacts that the viewer can read. */
export const listedFolderSchema = folderSchema.extend({artifactCount: z.number()});
export type ListedFolder = z.infer<typeof listedFolderSchema>;

export const folderEnvelopeSchema = z.object({folder: folderSchema});

/** The folder and the pin of one artifact, as the viewer sees them. */
export const placementSchema = z.object({
  artifactId: z.string(),
  folder: folderSchema.nullable(),
  pinned: z.boolean(),
});
export type ArtifactPlacement = z.infer<typeof placementSchema>;
