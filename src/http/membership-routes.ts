import type {Hono} from "hono";

import {InstallationAccessService} from "../application/installation-access.js";
import type {HttpEnvironment} from "./create-http-app.js";
import type {PageCapabilityRouteContext} from "./page-capability-routes.js";

/** Add the routes with which each person reads their account and whom to ask. */
export function registerMembershipRoutes(
  app: Hono<HttpEnvironment>,
  {run}: PageCapabilityRouteContext,
): void {
  app.get("/api/v1/membership", async (context) => {
    context.header("Cache-Control", "private, no-store");
    return context.json({
      membership: await run(context, InstallationAccessService.use((access) =>
        access.describeSelf(context.get("principal"))
      )),
    });
  });

  app.get("/api/v1/administrators", async (context) => {
    context.header("Cache-Control", "private, no-store");
    return context.json({
      administrators: await run(context, InstallationAccessService.use((access) =>
        access.listAdministrators(context.get("principal"))
      )),
    });
  });
}
