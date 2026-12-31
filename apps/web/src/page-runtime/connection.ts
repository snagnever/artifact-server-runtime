import {z} from "zod";

import {maximumReferenceCharacters} from "../../../../src/core/page-questions.js";
import {
  type ConnectionAnswer,
  deviceUses,
  type JsonValue,
  maximumOpenRequests,
  maximumProposedCharacters,
  maximumRecordingSeconds,
  maximumAgentMessageCharacters,
  maximumPublicationFiles,
  maximumPublicationRequestBytes,
  maximumRequestBytes,
  type PageErrorCode,
  type PageEvent,
  openPanels,
  type PageResponse,
  type PageResult,
} from "./protocol.ts";

/*
 * The trusted side of the bridge, for Review and for the public viewer. The
 * page chooses only what its request schema allows. The application adds the
 * artifact and, in Review, the session and the CSRF token.
 */

const requestIdSchema = z.number().int().positive();

// These names become path segments of a server route, so a name such as `..`
// must fail here. A nested path has a document ID between two names.
const collectionTarget = {
  collection: z.string().regex(
    /^[a-z][a-z0-9_-]{0,63}(?:\/[A-Za-z0-9][A-Za-z0-9._:@-]{0,127}\/[a-z][a-z0-9_-]{0,63}){0,2}$/u,
  ),
  scope: z.enum(["personal", "shared"]),
};
const documentTarget = {
  ...collectionTarget,
  documentId: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._:@-]{0,127}$/u),
};
const expectedRevision = z.number().int().nonnegative().optional();
// A schema for JSON would drop a `__proto__` member and recurse into any depth.
const documentValue = z.custom<JsonValue>((value) => value !== undefined);

const queryField = z.array(z.string().max(64)).max(4);
const queryOptions = {
  limit: z.number().int().positive().optional(),
  orderBy: z.object({
    direction: z.enum(["asc", "desc"]).optional(),
    field: queryField,
  }).strict().optional(),
  where: z.array(z.object({
    field: queryField,
    op: z.enum(["contains", "eq", "exists", "gt", "gte", "in", "lt", "lte", "ne"]),
    value: documentValue,
  }).strict()).max(10).optional(),
};
const watchNumber = z.number().int().positive();

const filePath = z.string().min(1).max(1_024);

const otherArtifactId = z.string().regex(/^[A-Za-z0-9_-]{1,100}$/u);

const commentTargetSchema = z.object({
  label: z.string().max(64),
  selector: z.string().min(1).max(1_024),
  tagName: z.string().min(1).max(64),
  text: z.string().max(400),
}).strict();

const pageRequestSchema = z.discriminatedUnion("operation", [
  z.object({id: requestIdSchema, operation: z.literal("whoami")}).strict(),
  z.object({id: requestIdSchema, operation: z.literal("capabilities")}).strict(),
  z.object({id: requestIdSchema, operation: z.literal("profile.me")}).strict(),
  z.object({id: requestIdSchema, operation: z.literal("device.takePhoto")}).strict(),
  z.object({id: requestIdSchema, operation: z.literal("device.watchMotion")}).strict(),
  z.object({id: requestIdSchema, operation: z.literal("device.unwatchMotion")}).strict(),
  z.object({
    id: requestIdSchema,
    maximumSeconds: z.number().min(1).max(maximumRecordingSeconds).optional(),
    operation: z.literal("device.recordAudio"),
  }).strict(),
  z.object({
    id: requestIdSchema,
    language: z.string().regex(/^[A-Za-z]{2,8}(?:-[A-Za-z0-9]{1,8}){0,4}$/u).optional(),
    operation: z.literal("device.listen"),
  }).strict(),
  z.object({
    id: requestIdSchema,
    names: z.array(z.enum(deviceUses)).min(1).max(deviceUses.length),
    operation: z.literal("device.request"),
  }).strict(),
  z.object({
    content: z.instanceof(Blob),
    id: requestIdSchema,
    mediaType: z.string().max(200),
    name: z.string().max(1_000),
    operation: z.literal("downloads.save"),
  }).strict(),
  z.object({
    content: z.instanceof(Blob),
    id: requestIdSchema,
    mediaType: z.string().max(200),
    name: z.string().max(1_000),
    operation: z.literal("files.upload"),
  }).strict(),
  z.object({
    cursor: z.string().max(200).optional(),
    id: requestIdSchema,
    limit: z.number().int().positive().optional(),
    operation: z.literal("files.list"),
  }).strict(),
  z.object({
    fileId: z.string().regex(/^[A-Za-z0-9_-]{1,100}$/u),
    id: requestIdSchema,
    operation: z.literal("files.delete"),
  }).strict(),
  z.object({
    id: requestIdSchema,
    operation: z.literal("comments.open"),
    target: commentTargetSchema.optional(),
  }).strict(),
  z.object({
    body: z.string().trim().min(1).max(maximumProposedCharacters),
    id: requestIdSchema,
    operation: z.literal("comments.propose"),
    target: commentTargetSchema.optional(),
  }).strict(),
  z.object({
    id: requestIdSchema,
    operation: z.literal("interface.open"),
    panel: z.enum(openPanels),
  }).strict(),
  z.object({
    files: z.array(z.object({
      mediaType: z.string().trim().min(1).max(200).optional(),
      path: filePath,
      text: z.string(),
    }).strict()).min(1).max(maximumPublicationFiles),
    id: requestIdSchema,
    operation: z.literal("publish.save"),
    remove: z.array(filePath).max(maximumPublicationFiles).optional(),
  }).strict(),
  z.object({
    artifactId: otherArtifactId,
    id: requestIdSchema,
    operation: z.literal("projectFiles.list"),
  }).strict(),
  z.object({
    artifactId: otherArtifactId,
    id: requestIdSchema,
    offset: z.number().int().nonnegative().optional(),
    operation: z.literal("projectFiles.read"),
    path: filePath,
  }).strict(),
  z.object({
    id: requestIdSchema,
    operation: z.literal("profile.find"),
    text: z.string(),
  }).strict(),
  z.object({
    id: requestIdSchema,
    operation: z.literal("profile.get"),
    visitorIds: z.array(z.string().max(200)).max(100),
  }).strict(),
  z.object({
    ...collectionTarget,
    cursor: z.string().max(128).optional(),
    id: requestIdSchema,
    limit: z.number().int().positive().optional(),
    operation: z.literal("list"),
  }).strict(),
  z.object({
    ...collectionTarget,
    ...queryOptions,
    cursor: z.string().max(4_096).optional(),
    id: requestIdSchema,
    operation: z.literal("query"),
  }).strict(),
  z.object({
    ...collectionTarget,
    ...queryOptions,
    id: requestIdSchema,
    operation: z.literal("watch"),
    watch: watchNumber,
  }).strict(),
  z.object({
    id: requestIdSchema,
    operation: z.literal("unwatch"),
    watch: watchNumber,
  }).strict(),
  z.object({
    id: requestIdSchema,
    operation: z.literal("presence.start"),
    topic: z.string().max(64).optional(),
  }).strict(),
  z.object({id: requestIdSchema, operation: z.literal("presence.stop")}).strict(),
  z.object({
    id: requestIdSchema,
    operation: z.literal("presence.set"),
    state: z.record(z.string(), documentValue),
  }).strict(),
  z.object({
    id: requestIdSchema,
    operation: z.literal("agent.send"),
    text: z.string().trim().min(1).max(maximumAgentMessageCharacters),
  }).strict(),
  z.object({
    id: requestIdSchema,
    operation: z.literal("agent.ask"),
    question: requestIdSchema,
    reference: z.string().min(1).max(maximumReferenceCharacters).optional(),
    schema: z.record(z.string(), documentValue).optional(),
    text: z.string().trim().min(1),
  }).strict(),
  z.object({
    id: requestIdSchema,
    operation: z.literal("agent.cancel"),
    question: z.union([requestIdSchema, z.string().min(1).max(200)]),
  }).strict(),
  z.object({id: requestIdSchema, operation: z.literal("agent.questions")}).strict(),
  z.object({
    id: requestIdSchema,
    operation: z.literal("events.send"),
    topic: z.string().max(64),
    value: documentValue,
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

/** One valid request of a page. */
export type PageRequest = z.infer<typeof pageRequestSchema>;

const pageErrorCodes = new Map<string, PageErrorCode>([
  ["ARTIFACT_NOT_FOUND", "unavailable"],
  ["AUTHORIZATION_DENIED", "access_denied"],
  ["CONSENT_REQUIRED", "consent_required"],
  ["DATA_ACCESS_DENIED", "access_denied"],
  ["DATA_QUOTA_EXCEEDED", "quota_exceeded"],
  ["DATA_RATE_LIMITED", "rate_limited"],
  ["REQUEST_RATE_LIMITED", "rate_limited"],
  ["DOCUMENT_CONFLICT", "conflict"],
  ["DOCUMENT_NOT_FOUND", "not_found"],
  ["DOCUMENT_TOO_LARGE", "too_large"],
  ["FILE_NOT_FOUND", "not_found"],
  ["FILE_REFUSED", "file_refused"],
  ["FILE_TOO_LARGE", "too_large"],
  ["INVALID_CAPABILITY_REQUEST", "invalid_request"],
  ["INVALID_DOCUMENT", "invalid_request"],
  ["INVALID_INPUT", "invalid_request"],
  ["INVALID_MANIFEST_PATH", "invalid_request"],
  ["PROJECT_ARCHIVED", "access_denied"],
  ["PUBLISH_CONFLICT", "conflict"],
  ["RUNTIME_NOT_DECLARED", "not_declared"],
]);

/** The page learns only a code, never the text of a server error. */
export function pageErrorCode(serverCode: string): PageErrorCode {
  return pageErrorCodes.get(serverCode) ?? "failed";
}

/** A failure that the page can read. */
export class PageRequestRefused extends Error {
  readonly code: PageErrorCode;

  constructor(code: PageErrorCode) {
    super(code);
    this.name = "PageRequestRefused";
    this.code = code;
  }
}

/** What the application does for one connected page. */
export interface PageService {
  /** Stop everything that the page started. */
  readonly close: () => void;
  readonly perform: (request: PageRequest) => Promise<PageResult>;
}

/**
 * Answer the requests of one page on its port until the preview closes. The
 * service can send events to the page at any time.
 *
 * Returns a function that closes the port and the service.
 */
export function connectPage(
  port: MessagePort,
  openService: (send: (event: PageEvent) => void) => PageService,
): () => void {
  const service = openService((event) => port.postMessage(event));
  let lastId = 0;
  let openRequests = 0;

  const answer = async (id: number, result: () => Promise<PageResult>): Promise<void> => {
    let response: PageResponse;
    try {
      response = {id, ok: true, value: await result()};
    } catch (cause) {
      const code = cause instanceof PageRequestRefused ? cause.code : "failed";
      response = {error: {code}, id, ok: false};
    }
    port.postMessage(response);
  };
  const refuse = (id: number, code: PageErrorCode): Promise<void> =>
    answer(id, () => Promise.reject(new PageRequestRefused(code)));

  const receive = async (event: MessageEvent<unknown>): Promise<void> => {
    const message = readMessage(event);
    // Without an ID there is no request to answer.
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
      await answer(id, () => service.perform(request.data));
    } finally {
      openRequests -= 1;
    }
  };

  port.addEventListener("message", (event: MessageEvent<unknown>) => void receive(event));
  port.start();
  const ready: ConnectionAnswer = {type: "ready"};
  port.postMessage(ready);
  return () => {
    service.close();
    port.close();
  };
}

const attachmentSchema = z.object({content: z.instanceof(Blob)});

/**
 * Reduce a cloned object to plain JSON, so that no `Map` or cycle reaches the
 * request schema, and measure it. Only `content` can be a `Blob`, and only the
 * operations that expect one accept it.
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
  const parsed = z.looseObject({id: requestIdSchema}).safeParse(content);
  if (!parsed.success) return null;
  const attached = attachmentSchema.safeParse(data);
  return {
    content: attached.success ? {...parsed.data, content: attached.data.content} : content,
    id: parsed.data.id,
    tooLarge: new TextEncoder().encode(text).byteLength >
      (parsed.data["operation"] === "publish.save"
        ? maximumPublicationRequestBytes
        : maximumRequestBytes),
  };
}
