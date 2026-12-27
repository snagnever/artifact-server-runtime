import type {Hono} from "hono";
import {z} from "zod";

import {ArtifactStatisticsService} from "../application/artifact-statistics.js";
import type {HttpEnvironment} from "./create-http-app.js";
import type {PageCapabilityRouteContext} from "./page-capability-routes.js";

const administrationRoute = "/api/v1/administration/statistics";
const viewerActivitySchema = z.object({viewerActivity: z.boolean()}).strict();

/** Add the routes that count the openings of artifacts and show the numbers. */
export function registerArtifactStatisticsRoutes(
  app: Hono<HttpEnvironment>,
  {boundedJsonBody, run, target}: PageCapabilityRouteContext,
): void {
  app.post("/api/v1/artifacts/:artifactId/views", async (context) => {
    await run(context, ArtifactStatisticsService.use((statistics) =>
      statistics.recordView(target(context))
    ));
    return context.body(null, 204);
  });

  app.get("/api/v1/artifacts/:artifactId/statistics", async (context) => {
    context.header("Cache-Control", "private, no-store");
    return context.json(await run(context, ArtifactStatisticsService.use((statistics) =>
      statistics.find(target(context))
    )));
  });

  app.get(administrationRoute, async (context) => {
    context.header("Cache-Control", "private, no-store");
    return context.json(await run(context, ArtifactStatisticsService.use((statistics) =>
      statistics.list(context.get("principal"))
    )));
  });

  app.put(administrationRoute, boundedJsonBody, async (context) => {
    const {viewerActivity} = viewerActivitySchema.parse(await context.req.json());
    await run(context, ArtifactStatisticsService.use((statistics) =>
      statistics.setViewerActivity(context.get("principal"), viewerActivity)
    ));
    return context.json({viewerActivity});
  });
}
