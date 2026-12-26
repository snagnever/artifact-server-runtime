import {z} from "zod";

import {api, ApiError} from "@/api/client";
import {
  type ConnectionAnswer,
  type JsonValue,
  maximumOpenRequests,
  maximumRequestBytes,
  type PageErrorCode,
  type PageResponse,
  type PageResult,
} from "@/page-runtime/protocol";
import type {PageDataSession} from "./use-page-data.ts";

/*
 * The trusted side of the bridge. The page chooses only what its request
 * schema allows. Review adds the artifact, the session, and the CSRF token.
 */

const requestIdSchema = z.number().int().positive();

// These names become path segments of a server route, so a name such as `..`
// must fail here.
const collectionTarget = {
  collection: z.string().regex(/^[a-z][a-z0-9_-]{0,63}$/u),
  scope: z.enum(["personal", "shared"]),
};
const documentTarget = {
  ...collectionTarget,
  documentId: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._:@-]{0,127}$/u),
};
const expectedRevision = z.number().int().nonnegative().optional();
// A schema for JSON would drop a `__proto__` member and recurse into any depth.
const documentValue = z.custom<JsonValue>((value) => value !== undefined);

const pageRequestSchema = z.discriminatedUnion("operation", [
  z.object({id: requestIdSchema, operation: z.literal("whoami")}).strict(),
  z.object({
    ...collectionTarget,
    cursor: z.string().max(128).optional(),
    id: requestIdSchema,
    limit: z.number().int().positive().optional(),
    operation: z.literal("list"),
  }).strict(),
  z.object({...documentTarget, id: requestIdSchema, operation: z.literal("get")}).strict(),
  z.object({
    ...documentTarget,
    expectedRevision,
    id: requestIdSchema,
    operation: z.enum(["merge", "set"]),
    value: documentValue,
  }).strict(),
  z.object({
    ...documentTarget,
    expectedRevision,
    id: requestIdSchema,
    operation: z.literal("delete"),
  }).strict(),
]);

type PageRequest = z.infer<typeof pageRequestSchema>;

const pageErrorCodes = new Map<string, PageErrorCode>([
  ["CONSENT_REQUIRED", "consent_required"],
  ["DATA_ACCESS_DENIED", "access_denied"],
  ["DATA_QUOTA_EXCEEDED", "quota_exceeded"],
  ["DOCUMENT_CONFLICT", "conflict"],
  ["DOCUMENT_NOT_FOUND", "not_found"],
  ["DOCUMENT_TOO_LARGE", "too_large"],
  ["INVALID_DOCUMENT", "invalid_request"],
  ["INVALID_INPUT", "invalid_request"],
  ["RUNTIME_NOT_DECLARED", "not_declared"],
]);

/** A request that Review refuses without a server error. */
class PageRequestRefused extends Error {
  readonly code: PageErrorCode;

  constructor(code: PageErrorCode) {
    super(code);
    this.name = "PageRequestRefused";
    this.code = code;
  }
}

/** The page learns only a code, never the text of a server error. */
function pageErrorCode(cause: unknown): PageErrorCode {
  if (cause instanceof PageRequestRefused) return cause.code;
  if (cause instanceof ApiError) return pageErrorCodes.get(cause.code) ?? "failed";
  return "failed";
}

/** The artifact that Review opened. A request can never name another one. */
interface PageArtifact {
  readonly artifactId: string;
  readonly projectId: string;
}

async function callServer(
  artifact: PageArtifact,
  request: Exclude<PageRequest, {operation: "whoami"}>,
): Promise<PageResult> {
  const {collection, scope} = request;
  const target = {...artifact, collection, scope};
  if (request.operation === "list") return api.documents(target, request);
  const document = {...target, documentId: request.documentId};
  if (request.operation === "get") return api.document(document);
  const change = {expectedRevision: request.expectedRevision};
  if (request.operation === "delete") return api.deleteDocument(document, change);
  return api.writeDocument(document, request.operation, {...change, value: request.value});
}

/**
 * Perform one request. The server checks the consent of the person each time,
 * so an answer that changes in another tab applies at the next request.
 */
async function perform(
  artifact: PageArtifact,
  requireConsent: PageDataSession["requireConsent"],
  request: PageRequest,
): Promise<PageResult> {
  if (request.operation === "whoami") {
    const {declaration, viewer} = await acceptedRuntime(requireConsent);
    if (declaration === null) throw new PageRequestRefused("not_declared");
    return viewer;
  }
  try {
    return await callServer(artifact, request);
  } catch (cause) {
    if (!(cause instanceof ApiError) || cause.code !== "CONSENT_REQUIRED") throw cause;
  }
  await acceptedRuntime(requireConsent);
  return callServer(artifact, request);
}

async function acceptedRuntime(requireConsent: PageDataSession["requireConsent"]) {
  const runtime = await requireConsent();
  if (runtime === null) throw new PageRequestRefused("consent_required");
  return runtime;
}

/**
 * Answer the requests of one page on its port until the preview closes.
 *
 * Returns a function that closes the port.
 */
export function connectPage(
  port: MessagePort,
  artifact: PageArtifact,
  requireConsent: PageDataSession["requireConsent"],
): () => void {
  let lastId = 0;
  let openRequests = 0;

  const answer = async (id: number, result: () => Promise<PageResult>): Promise<void> => {
    let response: PageResponse;
    try {
      response = {id, ok: true, value: await result()};
    } catch (cause) {
      response = {error: {code: pageErrorCode(cause)}, id, ok: false};
    }
    port.postMessage(response);
  };
  const refuse = (id: number, code: PageErrorCode): Promise<void> =>
    answer(id, () => Promise.reject(new PageRequestRefused(code)));

  const receive = async (event: MessageEvent<unknown>): Promise<void> => {
    const message = readMessage(event);
    // Without an ID there is no request that Review can answer.
    if (message === null) return;
    const {id} = message;
    if (id <= lastId) return refuse(id, "invalid_request");
    lastId = id;
    if (message.tooLarge) return refuse(id, "too_large");
    const request = pageRequestSchema.safeParse(message.content);
    if (!request.success || openRequests >= maximumOpenRequests) {
      return refuse(id, "invalid_request");
    }
    openRequests += 1;
    try {
      await answer(id, () => perform(artifact, requireConsent, request.data));
    } finally {
      openRequests -= 1;
    }
  };

  port.addEventListener("message", (event: MessageEvent<unknown>) => void receive(event));
  port.start();
  const ready: ConnectionAnswer = {type: "ready"};
  port.postMessage(ready);
  return () => port.close();
}

/**
 * Reduce a cloned object to plain JSON, so that no `Map`, `Blob`, or cycle
 * reaches the request schema, and measure it.
 */
function readMessage({data}: MessageEvent<unknown>): {
  readonly content: unknown;
  readonly id: number;
  readonly tooLarge: boolean;
} | null {
  let text: string | undefined;
  try {
    text = JSON.stringify(data);
  } catch {
    // A cycle or a BigInt has no JSON form.
    return null;
  }
  if (text === undefined) return null;
  const content: unknown = JSON.parse(text);
  const parsed = z.object({id: requestIdSchema}).safeParse(content);
  if (!parsed.success) return null;
  return {
    content,
    id: parsed.data.id,
    tooLarge: new TextEncoder().encode(text).byteLength > maximumRequestBytes,
  };
}
