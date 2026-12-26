import {api, ApiError, type RuntimeCapabilities} from "@/api/client";
import {
  connectPage,
  pageErrorCode,
  type PageRequest,
  PageRequestRefused,
  type SendMotion,
} from "@/page-runtime/connection";
import {
  type DeviceUse,
  maximumUploadBytes,
  type PageResult,
} from "@/page-runtime/protocol";
import {saveDownload} from "@/page-runtime/downloads";
import {type DeviceRequest, neededUses, useDevice} from "./page-device-requests.ts";
import type {PageActions} from "./use-page-actions.ts";
import type {PageDataSession} from "./use-page-data.ts";

/** The artifact that Review opened. A request can never name another one. */
interface PageArtifact {
  readonly artifactId: string;
  /** Set while a manager uses the page as a member. */
  readonly asRole: "member" | null;
  readonly projectId: string;
}

/** What the page can do in Review itself. */
type ReviewActions = Pick<PageActions, "comments" | "confirmations" | "motion" | "openPanel">;

/** A request that Review performs without the server. */
type LocalRequest =
  | DeviceRequest
  | Extract<PageRequest, {
    operation: "comments.open" | "comments.propose" | "downloads.save" | "interface.open";
  }>;

function isLocalRequest(request: PageRequest): request is LocalRequest {
  return /^(?:comments|device|downloads|interface)\./u.test(request.operation);
}

async function performLocally(
  {artifactId, projectId}: PageArtifact,
  requireConsent: PageDataSession["requireConsent"],
  actions: ReviewActions,
  request: LocalRequest,
  sendMotion: SendMotion,
): Promise<PageResult> {
  // An undeclared capability is refused before Review asks for consent.
  const {declaration} = await api.artifactRuntime(projectId, artifactId);
  if (!declaresRequest(declaration?.capabilities ?? {}, request)) {
    throw new PageRequestRefused("not_declared");
  }
  await acceptedRuntime(requireConsent);
  if (request.operation === "downloads.save") {
    return saveDownload(actions.confirmations(), request);
  }
  if (request.operation === "comments.open") {
    actions.comments.open(request.target ?? null);
    return null;
  }
  if (request.operation === "comments.propose") {
    return actions.comments.propose(request.body, request.target ?? null);
  }
  if (request.operation === "interface.open") {
    actions.openPanel(request.panel);
    return null;
  }
  return useDevice(actions, request, sendMotion);
}

function declaresRequest(
  {comments, device, downloads, interface: panels}: RuntimeCapabilities,
  request: LocalRequest,
): boolean {
  if (request.operation === "comments.open" || request.operation === "comments.propose") {
    return comments !== undefined;
  }
  if (request.operation === "downloads.save") return downloads !== undefined;
  if (request.operation === "interface.open") return panels !== undefined;
  const declared: readonly DeviceUse[] = device?.use ?? [];
  return neededUses(request).every((use) => declared.includes(use));
}

async function callServer(
  artifact: PageArtifact,
  request: Exclude<PageRequest, LocalRequest | {operation: "whoami"}>,
): Promise<PageResult> {
  const {artifactId, projectId} = artifact;
  switch (request.operation) {
    case "capabilities": {
      const {declaration} = await api.artifactRuntime(projectId, artifactId);
      return Object.keys(declaration?.capabilities ?? {});
    }
    case "profile.me": {
      const person = await api.profile(projectId, artifactId);
      return {...person, role: artifact.asRole ?? person.role};
    }
    case "profile.find":
      return (await api.people(projectId, artifactId, {text: request.text})).people;
    case "profile.get": {
      const {visitorIds} = request;
      return (await api.people(projectId, artifactId, {visitorIds})).people;
    }
    case "files.delete":
      return api.deleteFile(artifact, request.fileId);
    case "files.list":
      return api.files(artifact, request);
    case "files.upload":
      if (request.content.size > maximumUploadBytes) {
        throw new PageRequestRefused("too_large");
      }
      return api.uploadFile(artifact, request);
    default:
      return callDocuments(artifact, request);
  }
}

async function callDocuments(
  artifact: PageArtifact,
  request: Extract<PageRequest, {collection: string}>,
): Promise<PageResult> {
  const {collection, scope} = request;
  const target = {...artifact, collection, scope};
  if (request.operation === "list") return api.documents(target, request);
  if (request.operation === "query") return api.queryDocuments(target, request);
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
  actions: ReviewActions,
  request: PageRequest,
  sendMotion: SendMotion,
): Promise<PageResult> {
  if (isLocalRequest(request)) {
    return performLocally(artifact, requireConsent, actions, request, sendMotion);
  }
  if (request.operation === "whoami") {
    const {declaration, viewer} = await acceptedRuntime(requireConsent);
    if (declaration === null) throw new PageRequestRefused("not_declared");
    return artifact.asRole === null ? viewer : {...viewer, manager: false};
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

/** Answer the requests of one page as the person who uses Review. */
export function connectReviewPage(
  port: MessagePort,
  artifact: PageArtifact,
  requireConsent: PageDataSession["requireConsent"],
  actions: ReviewActions,
): () => void {
  return connectPage(port, async (request, sendMotion) => {
    try {
      return await perform(artifact, requireConsent, actions, request, sendMotion);
    } catch (cause) {
      if (!(cause instanceof ApiError)) throw cause;
      throw new PageRequestRefused(pageErrorCode(cause.code));
    }
  });
}
