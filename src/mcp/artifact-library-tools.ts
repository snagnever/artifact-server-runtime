import {z} from "zod";

import {ArtifactLibraryService} from "../application/artifact-library.js";
import {
  type ArtifactPlacement,
  maximumFolderNameLength,
  maximumPinnedArtifacts,
  maximumProjectFolders,
} from "../core/artifact-library.js";
import {
  artifactIdSchema,
  optionalProjectIdSchema,
} from "./artifact-tool-schemas.js";
import type {ToolGroupContext} from "./tool-group.js";
import {
  additiveWriteAnnotations,
  destructiveWriteAnnotations,
  idempotentWriteAnnotations,
  readOnlyAnnotations,
  toolResult,
} from "./tool-results.js";

/** The limits of the library, for `artifact_capabilities`. */
export const libraryCapability = {
  schema: z.object({
    maximumFoldersPerProject: z.number(),
    maximumPinnedArtifacts: z.number(),
    tools: z.array(z.string()),
  }).strict(),
  value: {
    maximumFoldersPerProject: maximumProjectFolders,
    maximumPinnedArtifacts,
    tools: [
      "folder_list",
      "folder_create",
      "folder_rename",
      "folder_delete",
      "artifact_set_folder",
      "artifact_set_pinned",
    ],
  },
};

export const folderIdSchema = z.string().min(1).max(200);
const folderNameSchema = z.string().min(1).max(4 * maximumFolderNameLength)
  .describe(
    `1 to ${maximumFolderNameLength} characters. The server removes spaces at both ends. Names are unique in the project, without regard to case.`,
  );
const folderSchema = z.object({
  createdAt: z.string(),
  id: z.string(),
  name: z.string(),
  projectId: z.string(),
}).strict();
const placementSchema = z.object({
  artifactId: z.string(),
  folder: folderSchema.nullable(),
  pinned: z.boolean(),
}).strict();

const placementOf = (artifactId: string, {folder, pinned}: ArtifactPlacement) =>
  ({artifactId, folder, pinned});

/** Register the tools for folders and pinned artifacts. */
export function registerArtifactLibraryTools(context: ToolGroupContext): void {
  const {principal} = context;

  context.register(
    "folder_list",
    {
      title: "List folders",
      description:
        "List the folders of a project. A folder is a label for artifacts and has no access rule. artifactCount counts only the artifacts that you can read. Use artifact_list with folderId to list the artifacts of a folder.",
      inputSchema: z.object({projectId: optionalProjectIdSchema}).strict(),
      outputSchema: z.object({
        folders: z.array(folderSchema.extend({artifactCount: z.number()})),
      }).strict(),
      annotations: readOnlyAnnotations,
    },
    ({projectId}) => toolResult(async () => ({
      folders: [...await context.run(ArtifactLibraryService.use((library) =>
        library.listFolders({principal, projectId})
      ))],
    })),
  );

  context.register(
    "folder_create",
    {
      title: "Create a folder",
      description:
        "Create a folder in a project. A folder cannot contain another folder. If the name exists, the call fails with FOLDER_ALREADY_EXISTS and names the ID of that folder.",
      inputSchema: z.object({
        name: folderNameSchema,
        projectId: optionalProjectIdSchema,
      }).strict(),
      outputSchema: z.object({folder: folderSchema}).strict(),
      annotations: additiveWriteAnnotations,
    },
    ({name, projectId}) => toolResult(async () => ({
      folder: await context.run(ArtifactLibraryService.use((library) =>
        library.createFolder({name, principal, projectId})
      )),
    })),
  );

  context.register(
    "folder_rename",
    {
      title: "Rename a folder",
      description: "Change the name of a folder. Its ID and its artifacts stay the same.",
      inputSchema: z.object({
        folderId: folderIdSchema,
        name: folderNameSchema,
        projectId: optionalProjectIdSchema,
      }).strict(),
      outputSchema: z.object({folder: folderSchema}).strict(),
      annotations: idempotentWriteAnnotations,
    },
    (input) => toolResult(async () => ({
      folder: await context.run(ArtifactLibraryService.use((library) =>
        library.renameFolder({...input, principal})
      )),
    })),
  );

  context.register(
    "folder_delete",
    {
      title: "Delete a folder",
      description:
        "Delete a folder. This deletes no artifact: the artifacts of the folder are then in no folder.",
      inputSchema: z.object({
        folderId: folderIdSchema,
        projectId: optionalProjectIdSchema,
      }).strict(),
      outputSchema: z.object({deletedFolderId: z.string()}).strict(),
      annotations: destructiveWriteAnnotations,
    },
    (input) => toolResult(async () => {
      await context.run(ArtifactLibraryService.use((library) =>
        library.deleteFolder({...input, principal})
      ));
      return {deletedFolderId: input.folderId};
    }),
  );

  context.register(
    "artifact_set_folder",
    {
      title: "Move an artifact to a folder",
      description:
        "Put an artifact in a folder of its project, or send folderId null to take it out of its folder. An artifact is in at most one folder. The move creates no version and does not change who can read the artifact.",
      inputSchema: z.object({
        artifactId: artifactIdSchema,
        folderId: folderIdSchema.nullable(),
        projectId: optionalProjectIdSchema,
      }).strict(),
      outputSchema: placementSchema,
      annotations: idempotentWriteAnnotations,
    },
    (input) => toolResult(async () =>
      placementOf(
        input.artifactId,
        await context.run(ArtifactLibraryService.use((library) =>
          library.setFolder({...input, principal})
        )),
      )
    ),
  );

  context.register(
    "artifact_set_pinned",
    {
      title: "Pin an artifact",
      description:
        `Pin an artifact for the account of this connection, or remove the pin. Other people do not see the pin. The maximum is ${maximumPinnedArtifacts} pinned artifacts. Use artifact_list with pinned true to list them.`,
      inputSchema: z.object({
        artifactId: artifactIdSchema,
        pinned: z.boolean(),
        projectId: optionalProjectIdSchema,
      }).strict(),
      outputSchema: placementSchema,
      annotations: idempotentWriteAnnotations,
    },
    (input) => toolResult(async () =>
      placementOf(
        input.artifactId,
        await context.run(ArtifactLibraryService.use((library) =>
          library.setPinned({...input, principal})
        )),
      )
    ),
  );
}
