import {Redacted} from "effect";
import type {Context, Hono} from "hono";
import {z} from "zod";

import {
  defaultFilePageSize,
  type FileCommand,
  UploadedFileService,
} from "../application/uploaded-files.js";
import {InvalidCapabilityRequest} from "../core/errors.js";
import {browserMediaType, type UploadedFile} from "../core/uploaded-files.js";
import type {HttpEnvironment} from "./create-http-app.js";
import type {PageCapabilityRouteContext} from "./page-capability-routes.js";

const filesRoute = "/api/v1/artifacts/:artifactId/files";

/** The route that a file upload grant opens: the bytes of one planned file. */
export const plannedFileRoutePattern =
  /^\/api\/v1\/artifacts\/[^/]+\/files\/[^/]+\/content$/u;

// The file service is the single authority for the cursor and the page size.
const filePageQuerySchema = z.object({
  cursor: z.string().max(200).optional(),
  limit: z.coerce.number().default(defaultFilePageSize),
}).loose();

const fileRoleSchema = z.object({asRole: z.literal("member").exactOptional()}).loose();

/** What the routes use of the application that contains them. */
export type UploadedFileRouteContext = Pick<PageCapabilityRouteContext, "run" | "target">;

/** Read the page of a list that a request asks for. */
export function requestedFilePage(query: Readonly<Record<string, string>>) {
  const {cursor, limit} = filePageQuerySchema.parse(query);
  return {cursor: cursor ?? null, limit};
}

/**
 * Add the routes for the uploaded files of an artifact. The name of a file goes
 * in a header, so that it does not reach the address of a request or an access
 * log.
 */
export function registerUploadedFileRoutes(
  app: Hono<HttpEnvironment>,
  {run, target}: UploadedFileRouteContext,
): void {
  // A manager can use the page with the rules of a member.
  const caller = (context: Context<HttpEnvironment>): FileCommand => {
    const {asRole} = fileRoleSchema.parse(context.req.query());
    return asRole === undefined ? target(context) : {...target(context), asRole};
  };

  app.use(`${filesRoute}/*`, async (context, next) => {
    await next();
    context.header("Cache-Control", "private, no-store");
  });

  app.get(filesRoute, async (context) =>
    context.json(await run(
      context,
      UploadedFileService.use((files) =>
        files.listFiles({...caller(context), ...requestedFilePage(context.req.query())})
      ),
    )));

  app.post(filesRoute, async (context) => {
    const name = decodedName(context.req.header("x-file-name") ?? "");
    const file = await run(
      context,
      UploadedFileService.use((files) =>
        files.uploadFile({
          ...caller(context),
          body: context.req.raw.body ?? new Blob([]).stream(),
          mediaType: context.req.header("content-type") ?? "",
          name,
        })
      ),
    );
    return context.json(file, 201);
  });

  app.delete(`${filesRoute}/:fileId`, async (context) =>
    context.json(await run(
      context,
      UploadedFileService.use((files) =>
        files.deleteFile({...caller(context), fileId: context.req.param("fileId")})
      ),
    )));

  app.put(`${filesRoute}/:fileId/content`, async (context) => {
    const grant = context.get("uploadGrant");
    if (grant === null) {
      throw new InvalidCapabilityRequest({
        message: "This address accepts only the upload grant of the planned file.",
      });
    }
    const file = await run(
      context,
      UploadedFileService.use((files) =>
        files.receiveFile({
          artifactId: context.req.param("artifactId"),
          body: context.req.raw.body ?? new Blob([]).stream(),
          fileId: context.req.param("fileId"),
          grant: Redacted.make(grant, {label: "upload-grant"}),
        })
      ),
    );
    return context.json(file, 201);
  });
}

function decodedName(encoded: string): string {
  try {
    return decodeURIComponent(encoded);
  } catch {
    throw new InvalidCapabilityRequest({
      message: "The header X-File-Name must have the file name with percent-encoding.",
    });
  }
}

/** Where a content host delivers the uploaded files of its artifact. */
const uploadedFilePathPattern = /^\/\.artifactserver\/files\/([A-Za-z0-9_-]{1,100})$/u;

/** The file that a path on a content host names, or null for another path. */
export function requestedFileId(pathname: string): string | null {
  return uploadedFilePathPattern.exec(pathname)?.[1] ?? null;
}

/**
 * The headers of one uploaded file. A page has an opaque origin in Review, so
 * another origin must be able to read the file. No file can run a script, also
 * if a person opens it in its own tab.
 */
export function uploadedFileHeaders(file: UploadedFile): Headers {
  const shown = browserMediaType(file.mediaType);
  const policy = [
    "default-src 'none'",
    "img-src 'self' data:",
    "media-src 'self'",
    "style-src 'unsafe-inline'",
  ];
  // A browser cannot show a PDF file in a sandbox.
  if (file.mediaType !== "application/pdf") policy.push("sandbox");
  return new Headers({
    "Accept-Ranges": "bytes",
    "Access-Control-Allow-Origin": "*",
    "Cache-Control": "private, no-store",
    "Content-Disposition":
      `${shown === null ? "attachment" : "inline"}; filename*=UTF-8''${headerName(file.name)}`,
    "Content-Length": String(file.size),
    "Content-Security-Policy": policy.join("; "),
    "Content-Type": shown ?? "application/octet-stream",
    "Cross-Origin-Resource-Policy": "cross-origin",
    ETag: `"${file.sha256}"`,
    "Referrer-Policy": "no-referrer",
    "X-Content-Type-Options": "nosniff",
    "X-Robots-Tag": "noindex, nofollow",
  });
}

/** RFC 8187 does not allow these characters, and `encodeURIComponent` keeps them. */
function headerName(name: string): string {
  return encodeURIComponent(name.toWellFormed()).replaceAll(
    /['()*]/gu,
    (character) => `%${character.charCodeAt(0).toString(16).toUpperCase()}`,
  );
}
