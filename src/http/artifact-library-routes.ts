import type {Hono} from "hono";
import {z} from "zod";

import {
  ArtifactLibraryService,
  type LibraryCommand,
} from "../application/artifact-library.js";
import type {ArtifactPlacement} from "../core/artifact-library.js";
import type {HttpEnvironment} from "./create-http-app.js";
import type {PageCapabilityRouteContext} from "./page-capability-routes.js";

const foldersRoute = "/api/v1/projects/:projectId/folders";
const folderRoute = `${foldersRoute}/:folderId` as const;

const identifierSchema = z.string().min(1).max(200);
// The library service is the single authority for the rules of a name.
const folderNameSchema = z.object({name: z.string().max(1_000)}).strict();
// Publication and this route have the same rules for the name of an artifact.
const artifactNameSchema = z.object({name: z.string().max(1_000)}).strict();
const setFolderSchema = z.object({folderId: identifierSchema.nullable()}).strict();
const setPinnedSchema = z.object({pinned: z.boolean()}).strict();

const placementResponse = (artifactId: string, {folder, pinned}: ArtifactPlacement) =>
  ({artifactId, folder, pinned});

/** Add the routes for folders, pinned artifacts, and the names of artifacts. */
export function registerArtifactLibraryRoutes(
  app: Hono<HttpEnvironment>,
  {boundedJsonBody, run, target}: PageCapabilityRouteContext,
): void {
  const inProject = (
    principal: LibraryCommand["principal"],
    projectId: string,
  ): LibraryCommand => ({principal, projectId: identifierSchema.parse(projectId)});

  app.get(foldersRoute, async (context) =>
    context.json({
      folders: await run(context, ArtifactLibraryService.use((library) =>
        library.listFolders(
          inProject(context.get("principal"), context.req.param("projectId")),
        )
      )),
    }));

  app.post(foldersRoute, boundedJsonBody, async (context) => {
    const {name} = folderNameSchema.parse(await context.req.json());
    const folder = await run(context, ArtifactLibraryService.use((library) =>
      library.createFolder({
        ...inProject(context.get("principal"), context.req.param("projectId")),
        name,
      })
    ));
    return context.json({folder}, 201);
  });

  app.patch(folderRoute, boundedJsonBody, async (context) => {
    const {name} = folderNameSchema.parse(await context.req.json());
    return context.json({
      folder: await run(context, ArtifactLibraryService.use((library) =>
        library.renameFolder({
          ...inProject(context.get("principal"), context.req.param("projectId")),
          folderId: context.req.param("folderId"),
          name,
        })
      )),
    });
  });

  app.delete(folderRoute, async (context) => {
    await run(context, ArtifactLibraryService.use((library) =>
      library.deleteFolder({
        ...inProject(context.get("principal"), context.req.param("projectId")),
        folderId: context.req.param("folderId"),
      })
    ));
    return context.body(null, 204);
  });

  app.get("/api/v1/artifacts/:artifactId/library", async (context) =>
    context.json(placementResponse(
      context.req.param("artifactId"),
      await run(context, ArtifactLibraryService.use((library) =>
        library.getPlacement(target(context))
      )),
    )));

  app.put("/api/v1/artifacts/:artifactId/folder", boundedJsonBody, async (context) => {
    const {folderId} = setFolderSchema.parse(await context.req.json());
    return context.json(placementResponse(
      context.req.param("artifactId"),
      await run(context, ArtifactLibraryService.use((library) =>
        library.setFolder({...target(context), folderId})
      )),
    ));
  });

  app.put("/api/v1/artifacts/:artifactId/name", boundedJsonBody, async (context) => {
    const {name} = artifactNameSchema.parse(await context.req.json());
    return context.json({
      artifactId: context.req.param("artifactId"),
      name: await run(context, ArtifactLibraryService.use((library) =>
        library.renameArtifact({...target(context), name})
      )),
    });
  });

  app.put("/api/v1/artifacts/:artifactId/pin", boundedJsonBody, async (context) => {
    const {pinned} = setPinnedSchema.parse(await context.req.json());
    return context.json(placementResponse(
      context.req.param("artifactId"),
      await run(context, ArtifactLibraryService.use((library) =>
        library.setPinned({...target(context), pinned})
      )),
    ));
  });
}
