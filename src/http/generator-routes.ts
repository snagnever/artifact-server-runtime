import type {Hono} from "hono";
import {z} from "zod";

import {GeneratorService} from "../application/generators.js";
import {maximumGeneratorCommandCharacters} from "../core/generator.js";
import {maximumFilePartBytes} from "../core/publishing-limits.js";
import type {HttpEnvironment} from "./create-http-app.js";
import type {PageCapabilityRouteContext} from "./page-capability-routes.js";

const generatorRoute = "/api/v1/artifacts/:artifactId/generator";

const identifierSchema = z.string().min(1).max(200);
const pathSchema = z.string().min(1).max(1_024);
const versionQuerySchema = z.object({
  versionId: identifierSchema.nullable().default(null),
}).loose();
const fileQuerySchema = versionQuerySchema.extend({
  offset: z.coerce.number().int().nonnegative().default(0),
  path: pathSchema,
});
// The generator service is the single authority for the rules of the files.
const saveGeneratorSchema = z.object({
  command: z.string().max(maximumGeneratorCommandCharacters).nullable().default(null),
  entryPath: pathSchema.nullable().default(null),
  expectedCurrentVersionId: identifierSchema,
  keepOtherFiles: z.boolean().default(false),
  uploadId: identifierSchema,
}).strict();

/**
 * Add the routes for the files that create a page again. The bytes of a file go
 * in JSON, so that a browser never runs or shows them at the address of Review.
 */
export function registerGeneratorRoutes(
  app: Hono<HttpEnvironment>,
  {boundedJsonBody, run, target}: Pick<
    PageCapabilityRouteContext,
    "boundedJsonBody" | "run" | "target"
  >,
): void {
  // Hono also applies this pattern to the route without a file.
  app.use(`${generatorRoute}/*`, async (context, next) => {
    await next();
    context.header("Cache-Control", "private, no-store");
  });

  app.get(generatorRoute, async (context) => {
    const {versionId} = versionQuerySchema.parse(context.req.query());
    return context.json({
      generator: await run(context, GeneratorService.use((generators) =>
        generators.find({...target(context), versionId})
      )),
    });
  });

  app.get(`${generatorRoute}/content`, async (context) => {
    const {offset, path, versionId} = fileQuerySchema.parse(context.req.query());
    return context.json(await run(context, GeneratorService.use((generators) =>
      generators.readFile({
        ...target(context),
        maximumBytes: maximumFilePartBytes,
        offset,
        path,
        versionId,
      })
    )));
  });

  app.put(generatorRoute, boundedJsonBody, async (context) => {
    const input = saveGeneratorSchema.parse(await context.req.json());
    return context.json({
      generator: await run(context, GeneratorService.use((generators) =>
        generators.save({...target(context), ...input, files: []})
      )),
    });
  });

  app.delete(generatorRoute, async (context) =>
    context.json({
      deletedVersions: await run(context, GeneratorService.use((generators) =>
        generators.remove(target(context))
      )),
    }));
}
