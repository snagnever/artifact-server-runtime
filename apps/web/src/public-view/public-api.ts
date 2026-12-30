import {z} from "zod";

import type {PageConfirmations} from "@/page-runtime/confirmations";
import {
  pageErrorCode,
  type PageRequest,
  PageRequestRefused,
} from "@/page-runtime/connection";
import {saveDownload} from "@/page-runtime/downloads";
import type {JsonValue, PageResult, QueryOptions} from "@/page-runtime/protocol";
import type {PageWatches, WatchSource} from "@/page-runtime/watches";

/*
 * The reads of a person without an account. No request sends a cookie, so a
 * signed-in person gets the same answers as each other visitor.
 */

const publicArtifactSchema = z.object({
  capabilities: z.array(z.string()),
  id: z.string(),
  name: z.string(),
  /** Whether Review gives this person the owner's session without a sign-in. */
  opensAsOwner: z.boolean(),
  pageUrl: z.url(),
  /** The form that reports the page. Only the workspace service has it. */
  reportUrl: z.url().nullable(),
  /** The address in Review if a part of the page needs a sign-in. */
  reviewUrl: z.url().nullable(),
}).strict();

/** The public artifact that the viewer shows. */
export type PublicArtifact = z.infer<typeof publicArtifactSchema>;

const documentSchema = z.object({
  author: z.string(),
  collection: z.string(),
  createdAt: z.string(),
  id: z.string(),
  revision: z.number(),
  updatedAt: z.string(),
  value: z.record(z.string(), z.custom<JsonValue>()),
}).strict();

const documentPageSchema = z.object({
  documents: z.array(documentSchema),
  nextCursor: z.string().nullable(),
}).strict();

const filePageSchema = z.object({
  files: z.array(z.object({
    author: z.string(),
    createdAt: z.string(),
    id: z.string(),
    mediaType: z.string(),
    name: z.string(),
    sha256: z.string(),
    size: z.number(),
  }).strict()),
  nextCursor: z.string().nullable(),
}).strict();

const changesSchema = z.object({
  collections: z.array(z.object({
    collection: z.string(),
    scope: z.enum(["personal", "shared"]),
  }).strict()).nullable(),
  revision: z.number(),
}).strict();

/** The public route does not wait for a change. */
const changePauseMilliseconds = 10_000;

const errorSchema = z.object({error: z.object({code: z.string()}).loose()});

async function read<Schema extends z.ZodType>(
  artifactId: string,
  path: string,
  schema: Schema,
  options: Pick<RequestInit, "body" | "headers" | "method" | "signal"> = {},
): Promise<z.infer<Schema>> {
  const response = await fetch(
    `/api/v1/public/artifacts/${encodeURIComponent(artifactId)}${path}`,
    {...options, cache: "no-store", credentials: "omit"},
  );
  const body: unknown = await response.json();
  if (!response.ok) {
    const failure = errorSchema.safeParse(body);
    throw new PageRequestRefused(
      failure.success ? pageErrorCode(failure.data.error.code) : "failed",
    );
  }
  return schema.parse(body);
}

/** Read the name and the current page of a public artifact, or one file of it. */
export function readPublicArtifact(
  artifactId: string,
  path: string | null,
): Promise<PublicArtifact> {
  const query = path === null ? "" : `?${new URLSearchParams({path}).toString()}`;
  return read(artifactId, query, publicArtifactSchema);
}

function collectionPath(collection: string): string {
  return `/data/shared/${collection.split("/").map(encodeURIComponent).join("/")}`;
}

function queryPublicly(
  artifactId: string,
  {collection, cursor, limit, orderBy, where}: QueryOptions & {readonly collection: string},
): Promise<PageResult> {
  return read(artifactId, `${collectionPath(collection)}/query`, documentPageSchema, {
    body: JSON.stringify({cursor, limit, orderBy, where}),
    headers: {"Content-Type": "application/json"},
    method: "POST",
  });
}

/** Read what the watches of the page need as a person without an account. */
export function publicWatchSource({id}: PublicArtifact): WatchSource {
  return {
    pauseMilliseconds: changePauseMilliseconds,
    query: (request) => queryPublicly(id, request),
    readChanges: (after, _presence, signal) =>
      read(id, `/data/changes${after === null ? "" : `?after=${after}`}`, changesSchema, {signal}),
  };
}

/** Perform one request of the page as a person without an account. */
export async function performPublicly(
  {capabilities, id: artifactId}: PublicArtifact,
  request: PageRequest,
  confirmations: PageConfirmations,
  watches: PageWatches,
): Promise<PageResult> {
  if (request.operation === "whoami") return {manager: false, visitorId: null};
  if (request.operation === "capabilities") return capabilities;
  if (request.operation === "downloads.save") {
    if (!capabilities.includes("downloads")) throw new PageRequestRefused("not_declared");
    return saveDownload(confirmations, request);
  }
  if (request.operation === "files.list") {
    return read(artifactId, `/files?${pageQuery(request)}`, filePageSchema);
  }
  if (request.operation === "unwatch") {
    watches.stop(request.watch);
    return null;
  }
  const isRead = request.operation === "get" || request.operation === "list" ||
    request.operation === "query" || request.operation === "watch";
  if (!isRead || request.scope === "personal") {
    throw new PageRequestRefused("access_denied");
  }
  if (request.operation === "query") return queryPublicly(artifactId, request);
  if (request.operation === "watch") return watches.start(request);
  const collection = collectionPath(request.collection);
  if (request.operation === "get") {
    return read(
      artifactId,
      `${collection}/${encodeURIComponent(request.documentId)}`,
      documentSchema,
    );
  }
  return read(artifactId, `${collection}?${pageQuery(request)}`, documentPageSchema);
}

function pageQuery(
  {cursor, limit}: {
    readonly cursor?: string | undefined;
    readonly limit?: number | undefined;
  },
): URLSearchParams {
  const query = new URLSearchParams();
  if (cursor !== undefined) query.set("cursor", cursor);
  if (limit !== undefined) query.set("limit", String(limit));
  return query;
}
