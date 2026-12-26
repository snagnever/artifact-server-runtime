import {api, ApiError} from "@/api/client";
import {
  connectPage,
  pageErrorCode,
  type PageRequest,
  PageRequestRefused,
} from "@/page-runtime/connection";
import type {PageResult} from "@/page-runtime/protocol";
import type {PageDataSession} from "./use-page-data.ts";

/** The artifact that Review opened. A request can never name another one. */
interface PageArtifact {
  readonly artifactId: string;
  readonly projectId: string;
}

async function callServer(
  artifact: PageArtifact,
  request: Exclude<PageRequest, {operation: "whoami"}>,
): Promise<PageResult> {
  const {artifactId, projectId} = artifact;
  switch (request.operation) {
    case "capabilities": {
      const {declaration} = await api.artifactRuntime(projectId, artifactId);
      return Object.keys(declaration?.capabilities ?? {});
    }
    case "profile.me":
      return api.profile(projectId, artifactId);
    case "profile.find":
      return (await api.people(projectId, artifactId, {text: request.text})).people;
    case "profile.get": {
      const {visitorIds} = request;
      return (await api.people(projectId, artifactId, {visitorIds})).people;
    }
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

/** Answer the requests of one page as the person who uses Review. */
export function connectReviewPage(
  port: MessagePort,
  artifact: PageArtifact,
  requireConsent: PageDataSession["requireConsent"],
): () => void {
  return connectPage(port, async (request) => {
    try {
      return await perform(artifact, requireConsent, request);
    } catch (cause) {
      if (!(cause instanceof ApiError)) throw cause;
      throw new PageRequestRefused(pageErrorCode(cause.code));
    }
  });
}
