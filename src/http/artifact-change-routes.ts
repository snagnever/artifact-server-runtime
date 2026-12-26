import type {Hono} from "hono";
import {z} from "zod";

import {
  maximumChangeWaitSeconds,
  watchChanges,
} from "../application/change-watch.js";
import {selectableRoles} from "../core/artifact-data.js";
import type {HttpEnvironment} from "./create-http-app.js";
import type {PageCapabilityRouteContext} from "./page-capability-routes.js";

/** A revision that an earlier answer returned. */
export const documentRevisionSchema = z.coerce.number().int().nonnegative();

const changesRoute = "/api/v1/artifacts/:artifactId/data/changes";

const changesQuerySchema = z.object({
  after: documentRevisionSchema.optional(),
  asRole: z.enum(selectableRoles).optional(),
  /** An empty position also starts the presence. */
  presence: z.string().max(100).optional(),
  projectId: z.string().optional(),
  wait: z.coerce.number().min(0).max(maximumChangeWaitSeconds).default(0),
}).strict();

/**
 * Add the route that tells which collections changed, and who has the page
 * open. One request for both keeps the other connections of the browser free. It
 * can keep the request open until a change. It returns no document, so the client reads the changed
 * collection through the usual routes.
 */
export function registerArtifactChangeRoutes(
  app: Hono<HttpEnvironment>,
  {authenticate, mayWait, run, target}: PageCapabilityRouteContext,
): void {
  app.get(changesRoute, async (context) => {
    const {after, asRole, presence, wait} = changesQuerySchema.parse(context.req.query());
    const {presence: watched, ...changes} = await run(
      context,
      watchChanges(
        {
          ...target(context),
          after: after ?? null,
          asRole: asRole ?? null,
          presenceCursor: presence ?? null,
        },
        {
          authenticate: authenticate(context),
          mayWait: () => mayWait(context),
          seconds: wait,
        },
      ),
    );
    context.header("Cache-Control", "private, no-store");
    return context.json(watched === null ? changes : {...changes, presence: watched});
  });
}
