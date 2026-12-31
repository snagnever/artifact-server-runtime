import type {Hono} from "hono";

import {AiConnectionService} from "../application/ai-connections.js";
import type {HttpEnvironment} from "./create-http-app.js";
import type {PageCapabilityRouteContext} from "./page-capability-routes.js";

/** Add the route with the AI apps that the caller connected. */
export function registerAiConnectionRoutes(
  app: Hono<HttpEnvironment>,
  {run}: PageCapabilityRouteContext,
): void {
  app.get("/api/v1/ai-connections", async (context) => {
    context.header("Cache-Control", "private, no-store");
    return context.json({
      connections: await run(context, AiConnectionService.use((connections) =>
        connections.list(context.get("principal"))
      )),
    });
  });
}
