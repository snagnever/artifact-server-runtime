import {api, ApiError, type RuntimeCapabilities} from "@/api/client";
import {
  connectPage,
  pageErrorCode,
  type PageRequest,
  PageRequestRefused,
} from "@/page-runtime/connection";
import {
  type DeviceUse,
  maximumUploadBytes,
  type PageResult,
} from "@/page-runtime/protocol";
import {PageWatches, type WatchSource} from "@/page-runtime/watches";
import {saveDownload} from "@/page-runtime/downloads";
import {reachableAgent, sendAgentMessage} from "./page-agent-message.ts";
import {type DeviceRequest, neededUses, useDevice} from "./page-device-requests.ts";
import type {SendMotion} from "./page-motion.ts";
import {publishFromPage, type PageVersion} from "./page-publication.ts";
import {PagePresence, type PresenceSource} from "./page-presence.ts";
import {PageQuestions, type QuestionSource} from "./page-questions.ts";
import type {PageActions} from "./use-page-actions.ts";
import type {PageDataSession} from "./use-page-data.ts";

/** The version that Review shows. A request can never name another one. */
interface PageArtifact extends PageVersion {
  /** Set while a manager uses the page as a member. */
  readonly asRole: "member" | null;
}

/** What the page can do in Review itself. */
type ReviewActions = Pick<PageActions, "comments" | "confirmations" | "motion" | "openPanel" | "publications">;

/** What one connection uses to perform the requests of its page. */
interface PageConnectionContext {
  readonly actions: ReviewActions;
  readonly artifact: PageArtifact;
  readonly presence: PagePresence;
  readonly questions: PageQuestions;
  readonly requireConsent: PageDataSession["requireConsent"];
  readonly sendMotion: SendMotion;
  readonly watches: PageWatches;
}

/** The time that Review leaves between two requests that wait for a change. */
const changePauseMilliseconds = 1_000;

/** The time between two reads while a question waits for its answer. */
const questionPauseMilliseconds = 2_000;

/** A request that Review performs without the server. */
type LocalRequest =
  | DeviceRequest
  | Extract<PageRequest, {
    operation: `agent.${string}` | "comments.open" | "comments.propose" | "downloads.save" | "interface.open" | "publish.save";
  }>;

function isLocalRequest(request: PageRequest): request is LocalRequest {
  return /^(?:agent|comments|device|downloads|interface|publish)\./u.test(request.operation);
}

async function performLocally(
  {actions, artifact, questions, requireConsent, sendMotion}: PageConnectionContext,
  request: LocalRequest,
): Promise<PageResult> {
  const {artifactId, projectId} = artifact;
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
  if (request.operation === "agent.send") {
    return sendAgentMessage(artifact, actions.confirmations(), request.text);
  }
  if (request.operation === "agent.ask") {
    return questions.ask(request, actions.confirmations());
  }
  if (request.operation === "agent.cancel") {
    await questions.cancel(request.question, actions.confirmations());
    return null;
  }
  if (request.operation === "agent.questions") return questions.list();
  if (request.operation === "interface.open") {
    actions.openPanel(request.panel);
    return null;
  }
  if (request.operation === "publish.save") {
    if (!actions.publications.allowed()) throw new PageRequestRefused("access_denied");
    const published = await publishFromPage(artifact, actions.confirmations(), request);
    actions.publications.open();
    return published;
  }
  return useDevice(actions, request, sendMotion);
}

function declaresRequest(
  {comments, device, downloads, interface: panels, presence, publish, questions}: RuntimeCapabilities,
  request: LocalRequest,
): boolean {
  if (request.operation === "comments.open" || request.operation === "comments.propose") {
    return comments !== undefined;
  }
  if (request.operation === "agent.send") return presence?.agent === true;
  if (
    request.operation === "agent.ask" || request.operation === "agent.cancel" ||
    request.operation === "agent.questions"
  ) {
    return questions !== undefined;
  }
  if (request.operation === "downloads.save") return downloads !== undefined;
  if (request.operation === "interface.open") return panels !== undefined;
  if (request.operation === "publish.save") return publish !== undefined;
  const declared: readonly DeviceUse[] = device?.use ?? [];
  return neededUses(request).every((use) => declared.includes(use));
}

async function callServer(
  {artifact, presence, watches}: PageConnectionContext,
  request: Exclude<PageRequest, LocalRequest | {operation: "presence.stop" | "unwatch" | "whoami"}>,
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
    case "projectFiles.list":
      return api.projectFiles(projectId, artifactId, request.artifactId);
    case "projectFiles.read":
      return api.projectFile(projectId, artifactId, request);
    case "files.delete":
      return api.deleteFile(artifact, request.fileId);
    case "files.list":
      return api.files(artifact, request);
    case "files.upload":
      if (request.content.size > maximumUploadBytes) {
        throw new PageRequestRefused("too_large");
      }
      return api.uploadFile(artifact, request);
    case "presence.start": {
      const {declaration} = await api.artifactRuntime(projectId, artifactId);
      const declared = declaration?.capabilities.presence;
      const {topic} = request;
      if (declared === undefined || (topic !== undefined && !declared.topics.includes(topic))) {
        throw new PageRequestRefused("not_declared");
      }
      await presence.start();
      return null;
    }
    case "presence.set":
      await presence.set(request.state);
      return null;
    case "events.send":
      await presence.send(request.topic, request.value);
      return null;
    case "watch":
      return watches.start(request);
    default:
      return callDocuments(artifact, request);
  }
}

async function callDocuments(
  artifact: PageArtifact,
  request: Exclude<Extract<PageRequest, {collection: string}>, {operation: "watch"}>,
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
  context: PageConnectionContext,
  request: PageRequest,
): Promise<PageResult> {
  const {artifact, presence, requireConsent, watches} = context;
  if (isLocalRequest(request)) return performLocally(context, request);
  if (request.operation === "unwatch") {
    watches.stop(request.watch);
    return null;
  }
  if (request.operation === "presence.stop") {
    presence.stop();
    return null;
  }
  if (request.operation === "whoami") {
    const {declaration, viewer} = await acceptedRuntime(requireConsent);
    if (declaration === null) throw new PageRequestRefused("not_declared");
    return artifact.asRole === null ? viewer : {...viewer, manager: false};
  }
  try {
    return await callServer(context, request);
  } catch (cause) {
    if (!needsConsent(cause)) throw cause;
  }
  await acceptedRuntime(requireConsent);
  return callServer(context, request);
}

function needsConsent(cause: unknown): boolean {
  return cause instanceof PageRequestRefused
    ? cause.code === "consent_required"
    : cause instanceof ApiError && cause.code === "CONSENT_REQUIRED";
}

async function acceptedRuntime(requireConsent: PageDataSession["requireConsent"]) {
  const runtime = await requireConsent();
  if (runtime === null) throw new PageRequestRefused("consent_required");
  return runtime;
}

/** Read what the watches of one page need, as the person who uses Review. */
function watchSource(artifact: PageArtifact): WatchSource {
  return {
    pauseMilliseconds: changePauseMilliseconds,
    query: ({operation: _operation, watch: _watch, ...query}) =>
      refusing(api.queryDocuments({...artifact, ...query}, query)),
    readChanges: (after, presence, signal) =>
      refusing(api.dataChanges(artifact, after, presence, signal)),
  };
}

/** Write the presence of the person who uses Review. */
function presenceSource({artifactId, projectId}: PageArtifact): PresenceSource {
  return {
    enter: (state) => refusing(api.enterPage(projectId, artifactId, state)),
    send: (event) => refusing(api.sendPageEvent(projectId, artifactId, event)),
  };
}

/** Ask the agents of the person who uses Review. */
function questionSource({artifactId, projectId, versionId}: PageArtifact): QuestionSource {
  return {
    ask: (question, key) =>
      refusing(api.askAgent(projectId, artifactId, {...question, versionId}, key)),
    cancel: (questionId) => refusing(api.cancelQuestion(projectId, artifactId, questionId)),
    findAgents: async () =>
      (await refusing(api.questionAgents(projectId, artifactId))).map(reachableAgent),
    list: () => refusing(api.pageQuestions(projectId, artifactId)),
    pauseMilliseconds: questionPauseMilliseconds,
  };
}

/** Give the page a code instead of the failure of the server. */
async function refusing<Result>(result: Promise<Result>): Promise<Result> {
  try {
    return await result;
  } catch (cause) {
    if (!(cause instanceof ApiError)) throw cause;
    throw new PageRequestRefused(pageErrorCode(cause.code));
  }
}

/** Answer the requests of one page as the person who uses Review. */
export function connectReviewPage(
  port: MessagePort,
  artifact: PageArtifact,
  requireConsent: PageDataSession["requireConsent"],
  actions: ReviewActions,
): () => void {
  return connectPage(port, (send) => {
    const watches = new PageWatches(watchSource(artifact), send);
    const presence = new PagePresence(presenceSource(artifact), watches, send);
    const questions = new PageQuestions(questionSource(artifact));
    const context: PageConnectionContext = {
      actions,
      artifact,
      presence,
      questions,
      requireConsent,
      sendMotion: (motion) => send({motion}),
      watches,
    };
    return {
      close: () => {
        presence.close();
        questions.close();
        watches.close();
      },
      perform: (request) => refusing(perform(context, request)),
    };
  });
}
