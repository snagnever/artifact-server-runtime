import type {Schema} from "effect";
import type {Context, Hono} from "hono";
import {z} from "zod";

import {
  ArtifactDataService,
  documentWriteModes,
  maximumDocumentPageSize,
} from "../application/artifact-data.js";
import {documentScopes} from "../core/artifact-data.js";
import type {HttpEnvironment} from "./create-http-app.js";
import type {PageCapabilityRouteContext} from "./page-capability-routes.js";

const storedDataRoute = "/api/v1/artifacts/:artifactId/stored-data";

const pageQuerySchema = z.object({
  collection: z.string(),
  cursor: z.string().optional(),
}).loose();
const recordQuerySchema = z.object({
  collection: z.string(),
  documentId: z.string(),
}).loose();
// A person changes the record that the screen shows, so each change states its
// revision. The value stays as JSON.parse returned it.
const deletionSchema = z.object({expectedRevision: z.number()}).strict();
const changeSchema = deletionSchema.extend({
  value: z.custom<Schema.Json>((value) => value !== undefined),
}).strict();

/**
 * Add the routes for the shared data that a manager sees outside the page. They
 * need no answer to the question of the page, because no page uses them. They
 * never reach a personal area.
 */
export function registerStoredDataRoutes(
  app: Hono<HttpEnvironment>,
  {boundedJsonBody, run, target}: Pick<
    PageCapabilityRouteContext,
    "boundedJsonBody" | "run" | "target"
  >,
): void {
  const selection = (context: Context<HttpEnvironment>) => ({
    ...target(context),
    asRole: null,
    outsidePage: true,
    scope: documentScopes.shared,
  } as const);

  app.use(`${storedDataRoute}/*`, async (context, next) => {
    await next();
    context.header("Cache-Control", "private, no-store");
  });

  app.get(storedDataRoute, async (context) =>
    context.json(await run(
      context,
      ArtifactDataService.use((data) => data.listStoredData(selection(context))),
    )));

  app.get(`${storedDataRoute}/records`, async (context) => {
    const {collection, cursor} = pageQuerySchema.parse(context.req.query());
    const {documents, nextAfter} = await run(
      context,
      ArtifactDataService.use((data) =>
        data.listDocuments({
          ...selection(context),
          after: cursor ?? null,
          collection,
          limit: maximumDocumentPageSize,
        })
      ),
    );
    return context.json({documents, nextCursor: nextAfter});
  });

  app.put(`${storedDataRoute}/records`, boundedJsonBody, async (context) => {
    const record = recordQuerySchema.parse(context.req.query());
    const {expectedRevision, value} = changeSchema.parse(await context.req.json());
    const {revision, updatedAt} = await run(
      context,
      ArtifactDataService.use((data) =>
        data.writeDocument({
          ...selection(context),
          collection: record.collection,
          documentId: record.documentId,
          expectedRevision,
          idempotencyKey: null,
          mode: documentWriteModes.replace,
          value,
        })
      ),
    );
    return context.json({revision, updatedAt});
  });

  app.delete(`${storedDataRoute}/records`, boundedJsonBody, async (context) => {
    const record = recordQuerySchema.parse(context.req.query());
    const {expectedRevision} = deletionSchema.parse(await context.req.json());
    return context.json(await run(
      context,
      ArtifactDataService.use((data) =>
        data.deleteDocument({
          ...selection(context),
          collection: record.collection,
          documentId: record.documentId,
          expectedRevision,
        })
      ),
    ));
  });
}
