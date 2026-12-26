import {Effect} from "effect";
import type {Hono} from "hono";

import type {CapabilityCommand} from "../application/artifact-capability.js";
import {ArtifactFileService} from "../application/artifact-files.js";
import {ArtifactManagementService} from "../application/artifact-management.js";
import {
  applicationIconPath,
  drawnApplicationIcon,
  pngIconSide,
} from "../core/application-icon.js";
import {FileNotFound} from "../core/errors.js";
import {maximumFilePartBytes} from "../core/publishing-limits.js";
import type {HttpEnvironment} from "./create-http-app.js";
import type {PageCapabilityRouteContext} from "./page-capability-routes.js";

const applicationRoute = "/api/v1/artifacts/:artifactId/application";

/** The PNG icon that the current version supplies. */
interface SuppliedIcon {
  readonly bytes: Uint8Array;
  readonly side: number;
}

/**
 * Add the routes that let a browser install an artifact as an application. They
 * need the access of the person, because the manifest contains the name of the
 * artifact.
 */
export function registerArtifactApplicationRoutes(
  app: Hono<HttpEnvironment>,
  {run, target}: Pick<PageCapabilityRouteContext, "run" | "target">,
): void {
  app.use(`${applicationRoute}/*`, async (context, next) => {
    await next();
    context.header("Cache-Control", "private, no-store");
    context.header("X-Content-Type-Options", "nosniff");
  });

  app.get(`${applicationRoute}/manifest`, async (context) => {
    const {artifact, icon} = await run(
      context,
      Effect.gen(function*() {
        const management = yield* ArtifactManagementService;
        const details = yield* management.getArtifact(target(context));
        return {
          artifact: details.artifact,
          icon: yield* findSuppliedIcon(target(context)),
        };
      }),
    );
    const {id, name, projectId} = artifact;
    const project = encodeURIComponent(projectId);
    // The scope ends with a complete artifact ID, so it contains no other artifact.
    const address = `/app/${id}`;
    const source = (file: string) =>
      `/api/v1/artifacts/${id}/application/${file}?projectId=${project}`;
    const drawn = {sizes: "any", src: source("icon.svg"), type: "image/svg+xml"};
    return context.body(
      JSON.stringify({
        background_color: "#ffffff",
        display: "standalone",
        icons: icon === null
          ? [drawn]
          : [{
            sizes: `${icon.side}x${icon.side}`,
            src: source("icon.png"),
            type: "image/png",
          }, drawn],
        id: address,
        name,
        scope: address,
        start_url: `${address}?project=${project}`,
      }),
      200,
      {"Content-Type": "application/manifest+json"},
    );
  });

  app.get(`${applicationRoute}/icon.svg`, async (context) => {
    const {artifact} = await run(
      context,
      ArtifactManagementService.use((management) =>
        management.getArtifact(target(context))
      ),
    );
    return context.body(drawnApplicationIcon(artifact), 200, {
      "Content-Security-Policy": "default-src 'none'; sandbox",
      "Content-Type": "image/svg+xml",
    });
  });

  app.get(`${applicationRoute}/icon.png`, async (context) => {
    const icon = await run(context, findSuppliedIcon(target(context)));
    if (icon === null) {
      throw new FileNotFound({
        message: "The current version has no square PNG icon.",
      });
    }
    return context.body(new Uint8Array(icon.bytes), 200, {
      "Content-Security-Policy": "default-src 'none'; sandbox",
      "Content-Type": "image/png",
    });
  });
}

/** Read the icon file of the current version. An unusable file counts as absent. */
const findSuppliedIcon = Effect.fn("findSuppliedIcon")(function*(
  command: CapabilityCommand,
) {
  const files = yield* ArtifactFileService;
  const file = yield* files.readFile({
    ...command,
    maximumBytes: maximumFilePartBytes,
    offset: 0,
    path: applicationIconPath,
    versionId: null,
  }).pipe(Effect.catchTag("FileNotFound", () => Effect.succeed(null)));
  if (file === null || file.encoding !== "base64" || file.nextOffset !== null) {
    return null;
  }
  const bytes = Buffer.from(file.content, "base64");
  const side = pngIconSide(bytes);
  return side === null ? null : {bytes, side} satisfies SuppliedIcon;
});
