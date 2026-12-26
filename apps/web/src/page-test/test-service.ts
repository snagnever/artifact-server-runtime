import {publicViewerCapabilities} from "../../../../src/application/runtime-declaration.js";
import {declaredCapabilities} from "../../../../src/core/artifact-runtime.js";
import {
  type OpenConfirmation,
  PageConfirmations,
  type PageQuestion,
} from "../page-runtime/confirmations.ts";
import {
  type PageRequest,
  PageRequestRefused,
  type PageService,
} from "../page-runtime/connection.ts";
import {downloadName} from "../page-runtime/downloads.ts";
import {
  type DeviceUse,
  maximumDownloadBytes,
  maximumPublicationTextBytes,
  type PageErrorCode,
  type PageEvent,
  type PagePerson,
  type PageResult,
} from "../page-runtime/protocol.ts";
import {type PageChanges, PageWatches} from "../page-runtime/watches.ts";
import {PagePresence} from "../review/page-presence.ts";
import {PageQuestions} from "../review/page-questions.ts";
import type {ChangeSignal} from "./change-signal.ts";
import {RuleBroken} from "./rules.ts";
import type {TestAnswers, TestSettings} from "./settings.ts";
import type {TestDocuments} from "./test-documents.ts";
import type {FileRequest, TestFiles} from "./test-files.ts";
import type {TestPresence} from "./test-presence.ts";
import {testAgent, type TestQuestions} from "./test-questions.ts";
import {type ProjectFileRequest, readProjectFiles} from "./test-project-files.ts";
import {TestMotion, testPhoto, testRecording} from "./test-media.ts";

/** One request of the page, for the agent that makes the test. */
export interface TestCall {
  /** The code that the page got. Null for a result. */
  readonly error: PageErrorCode | null;
  readonly operation: string;
  /** The values that the page sent. A `Blob` appears with its type and its size. */
  readonly request: ReturnType<typeof describeRequest>;
}

/** What one test keeps while its page is open. */
export interface TestState {
  readonly calls: TestCall[];
  readonly changed: ChangeSignal;
  readonly documents: TestDocuments;
  readonly files: TestFiles;
  readonly presence: TestPresence;
  readonly questions: TestQuestions;
  settings: TestSettings;
}

const maximumCalls = 1_000;
const minimumSearchCharacters = 2;
const maximumSearchCharacters = 100;
const maximumFoundPeople = 20;

type DeviceRequest = Extract<PageRequest, {operation: `device.${string}`}>;
type ProfileRequest = Extract<PageRequest, {operation: `profile.${string}`}>;
type PresenceRequest = Extract<
  PageRequest,
  {operation: "events.send" | "presence.set" | "presence.start"}
>;
type ReviewRequest =
  | DeviceRequest
  | Extract<PageRequest, {
    operation: `agent.${string}` | "comments.open" | "comments.propose" | "downloads.save" | "interface.open" | "publish.save";
  }>;

/** Answer the requests of a page in the place of Review and of the server. */
export function openTestService(
  state: TestState,
  send: (event: PageEvent) => void,
): PageService {
  const {calls, documents} = state;
  const watches = new PageWatches({
    pauseMilliseconds: 0,
    query: async ({collection, limit, orderBy, scope, where}) =>
      withPageCode(() => documents.query({collection, limit, orderBy, scope, where})),
    readChanges: (after, position, signal) => readChanges(state, after, position, signal),
  }, send);
  const presence = new PagePresence(state.presence, watches, send);
  const questions = new PageQuestions(state.questions);
  const motion = new TestMotion(send);
  const confirmations = new PageConfirmations((open) => {
    if (open !== null) void answerQuestion(state.settings, open);
  });
  const context: ServiceContext = {
    confirmations,
    motion,
    presence,
    publishedVersions: 1,
    questions,
    state,
    watches,
  };
  return {
    close: () => {
      motion.stop();
      presence.close();
      questions.close();
      watches.close();
    },
    perform: async (request) => {
      let error: PageErrorCode | null = null;
      try {
        return await withPageCode(() => perform(context, request));
      } catch (cause) {
        error = cause instanceof PageRequestRefused ? cause.code : "failed";
        throw cause;
      } finally {
        calls.push({error, operation: request.operation, request: describeRequest(request)});
        if (calls.length > maximumCalls) calls.shift();
      }
    },
  };
}

interface ServiceContext {
  readonly confirmations: PageConfirmations;
  readonly motion: TestMotion;
  readonly presence: PagePresence;
  /** The number of the version that the page shows. */
  publishedVersions: number;
  readonly questions: PageQuestions;
  readonly state: TestState;
  readonly watches: PageWatches;
}

/** Answer after a change, as the server does. */
async function readChanges(
  state: TestState,
  after: number | null,
  position: string | null,
  signal: AbortSignal,
): Promise<PageChanges> {
  const {changed, documents, presence} = state;
  if (
    after === null || documents.hasChangedAfter(after) ||
    (position !== null && presence.hasChangedAfter(position))
  ) {
    const changes = documents.changesAfter(after);
    return position === null ? changes : {...changes, presence: presence.read(position)};
  }
  await changed.next(signal);
  return readChanges(state, after, position, signal);
}

/** Tell the agent the reason of a refused value, which a page never gets. */
async function withPageCode<Result>(
  run: () => Promise<Result> | Result,
): Promise<Result> {
  try {
    return await run();
  } catch (cause) {
    if (!(cause instanceof RuleBroken)) throw cause;
    console.warn(`Page test: ${cause.message}`);
    throw new PageRequestRefused("invalid_request");
  }
}

async function perform(context: ServiceContext, request: PageRequest): Promise<PageResult> {
  const {state: {documents, files, settings}, watches} = context;
  const {declaration, failures, visitor} = settings;
  const failure = failures[request.operation];
  if (failure !== undefined) throw new PageRequestRefused(failure);
  const isPublic = visitor.role === "public";
  const capabilities = declaredCapabilities(declaration);
  if (request.operation === "capabilities") {
    return Object.keys(capabilities).filter((name) =>
      !isPublic || publicViewerCapabilities.some((available) => available === name)
    );
  }
  if (request.operation === "unwatch") {
    watches.stop(request.watch);
    return null;
  }
  if (request.operation === "presence.stop") {
    context.presence.stop();
    return null;
  }
  if (isPublic && !worksInPublicViewer(request)) {
    throw new PageRequestRefused("access_denied");
  }
  if (isReviewRequest(request)) return performInReview(context, request);
  if (!isPublic) requireConsent(settings);
  if (request.operation === "whoami") {
    return isPublic
      ? {manager: false, visitorId: null}
      : {manager: visitor.role === "manager", visitorId: visitor.visitorId};
  }
  if (isProfileRequest(request)) return findPeople(settings, request);
  if (isPresenceRequest(request)) return performWithPeople(context, request);
  if (isFileRequest(request)) return files.perform(request);
  if (isProjectFileRequest(request)) {
    return readProjectFiles(
      settings.projectFiles,
      capabilities.projectFiles?.artifacts ?? null,
      request,
    );
  }
  return request.operation === "watch" ? watches.start(request) : documents.perform(request);
}

function requireConsent({answers}: TestSettings): void {
  if (!answers.consent) throw new PageRequestRefused("consent_required");
}

function worksInPublicViewer({operation}: PageRequest): boolean {
  return ["downloads.save", "files.list", "get", "list", "query", "watch", "whoami"]
    .includes(operation);
}

function isReviewRequest(request: PageRequest): request is ReviewRequest {
  return /^(?:agent|comments|device|downloads|interface|publish)\./u.test(request.operation);
}

function isProfileRequest(request: PageRequest): request is ProfileRequest {
  return request.operation.startsWith("profile.");
}

function isFileRequest(request: PageRequest): request is FileRequest {
  return request.operation.startsWith("files.");
}

function isPresenceRequest(request: PageRequest): request is PresenceRequest {
  return /^(?:events|presence)\./u.test(request.operation);
}

async function performWithPeople(
  {presence, state}: ServiceContext,
  request: PresenceRequest,
): Promise<null> {
  switch (request.operation) {
    case "events.send":
      await presence.send(request.topic, request.value);
      break;
    case "presence.set":
      await presence.set(request.state);
      break;
    default:
      state.presence.requireTopic(request.topic ?? null);
      await presence.start();
  }
  return null;
}

function isProjectFileRequest(request: PageRequest): request is ProjectFileRequest {
  return request.operation.startsWith("projectFiles.");
}

function findPeople(
  {answers, declaration, people, visitor}: TestSettings,
  request: ProfileRequest,
): PageResult {
  const {profile} = declaredCapabilities(declaration);
  if (profile === undefined) throw new PageRequestRefused("not_declared");
  const {email, name, role, visitorId} = visitor;
  if (request.operation === "profile.me") {
    const self = {name, role: role === "manager" ? role : "member", visitorId} as const;
    return profile.email && answers.email ? {...self, email} : self;
  }
  const everyone = [{name, visitorId}, ...people].toSorted(byName);
  if (request.operation === "profile.get") {
    return everyone.filter((person) => request.visitorIds.includes(person.visitorId));
  }
  const text = searchable(request.text);
  const {length} = Array.from(text);
  if (length < minimumSearchCharacters || length > maximumSearchCharacters) {
    throw new PageRequestRefused("invalid_request");
  }
  return everyone.filter((person) => searchable(person.name).includes(text))
    .slice(0, maximumFoundPeople);
}

function searchable(text: string): string {
  return text.normalize("NFKC").toLowerCase().trim();
}

function byName(left: PagePerson, right: PagePerson): number {
  if (left.name !== right.name) return left.name < right.name ? -1 : 1;
  return left.visitorId < right.visitorId ? -1 : 1;
}

async function performInReview(
  context: ServiceContext,
  request: ReviewRequest,
): Promise<PageResult> {
  const {confirmations, questions, state: {settings}} = context;
  if (!declaresRequest(settings, request)) throw new PageRequestRefused("not_declared");
  // The public viewer asks no question about the declaration.
  if (settings.visitor.role !== "public") requireConsent(settings);
  switch (request.operation) {
    case "agent.ask": return questions.ask(request, confirmations);
    case "agent.cancel":
      await questions.cancel(request.question, confirmations);
      return null;
    case "agent.questions": return questions.list();
    case "agent.send":
      return confirmations.confirm("agent", {
        kind: "agentMessage",
        message: {agents: [testAgent], send: async () => true, text: request.text},
      });
    case "comments.open": return null;
    case "comments.propose":
      return confirmations.confirm("comments", {
        comment: {body: request.body, post: async () => true, target: request.target ?? null},
        kind: "comment",
      });
    case "downloads.save": {
      const {content, mediaType, name} = request;
      if (content.size > maximumDownloadBytes) throw new PageRequestRefused("too_large");
      const file = {content, mediaType, name: downloadName(name)};
      await confirmations.confirm("downloads", {file, kind: "download"});
      return {name: file.name, size: content.size};
    }
    case "interface.open":
      if (confirmations.isOpen) throw new PageRequestRefused("conflict");
      return null;
    case "publish.save": return publish(context, request);
    default: return performOnDevice(context, request);
  }
}

function declaresRequest({declaration}: TestSettings, request: ReviewRequest): boolean {
  const capabilities = declaredCapabilities(declaration);
  switch (request.operation) {
    case "agent.ask":
    case "agent.cancel":
    case "agent.questions": return capabilities.questions !== undefined;
    case "agent.send": return capabilities.presence?.agent === true;
    case "comments.open":
    case "comments.propose": return capabilities.comments !== undefined;
    case "downloads.save": return capabilities.downloads !== undefined;
    case "interface.open": return capabilities.interface !== undefined;
    case "publish.save": return capabilities.publish !== undefined;
    default: {
      const declared = capabilities.device?.use ?? [];
      return neededUses(request).every((use) => declared.includes(use));
    }
  }
}

function neededUses(request: DeviceRequest): readonly DeviceUse[] {
  switch (request.operation) {
    case "device.listen": return ["speech"];
    case "device.recordAudio": return ["microphone"];
    case "device.request": return request.names;
    case "device.takePhoto": return ["camera"];
    default: return ["motion"];
  }
}

/** The files of the page stay as they are, because no server receives them. */
async function publish(
  context: ServiceContext,
  {files, remove = []}: Extract<PageRequest, {operation: "publish.save"}>,
): Promise<PageResult> {
  const bytes = files.reduce(
    (sum, {text}) => sum + new TextEncoder().encode(text).byteLength,
    0,
  );
  if (bytes > maximumPublicationTextBytes) throw new PageRequestRefused("too_large");
  const paths = [...files.map(({path}) => path), ...remove];
  if (new Set(paths).size !== paths.length) throw new PageRequestRefused("invalid_request");
  await context.confirmations.confirm("publish", {
    kind: "publication",
    publication: {
      changes: [],
      publish: async () => null,
      versionNumber: context.publishedVersions,
    },
  });
  context.publishedVersions += 1;
  const number = context.publishedVersions;
  return {number, versionId: `ver_test_${number}`};
}

async function performOnDevice(
  {confirmations, motion}: ServiceContext,
  request: DeviceRequest,
): Promise<PageResult> {
  switch (request.operation) {
    case "device.listen":
      return confirmations.confirm("device", {kind: "speech", language: request.language ?? null});
    case "device.recordAudio":
      return confirmations.confirm("device", {
        kind: "recording",
        maximumSeconds: request.maximumSeconds ?? 1,
      });
    case "device.request":
      return confirmations.confirm("device", {kind: "permissions", names: request.names});
    case "device.takePhoto":
      return confirmations.confirm("device", {kind: "photo"});
    case "device.unwatchMotion":
      motion.stop();
      return null;
    default:
      if (motion.isActive) throw new PageRequestRefused("conflict");
      await confirmations.confirm("device", {kind: "motion"});
      motion.start();
      return null;
  }
}

/** Answer one question as the settings say, in the place of the person. */
async function answerQuestion(
  {answers}: TestSettings,
  {answer, question}: OpenConfirmation,
): Promise<void> {
  const capability = capabilityOf(question);
  if (answers.refuse.includes(capability)) {
    answer({code: "declined"});
    return;
  }
  switch (question.kind) {
    case "agentMessage": return answer({result: {sent: true}});
    case "agentQuestion":
      return answer(await question.question.send(testAgent.id) ?? {code: "failed"});
    case "comment": return answer({result: {stored: true}});
    case "permissions":
      return answer({
        result: Object.fromEntries(question.names.map((name) => [name, "granted" as const])),
      });
    case "photo": return answer({result: await testPhoto()});
    case "recording": return answer({result: testRecording()});
    case "speech": return answer({result: {text: answers.speech}});
    default: return answer({result: null});
  }
}

function capabilityOf({kind}: PageQuestion): TestAnswers["refuse"][number] {
  switch (kind) {
    case "agentMessage": return "agent";
    case "agentQuestion": return "questions";
    case "comment": return "comments";
    case "download": return "downloads";
    case "publication": return "publish";
    default: return "device";
  }
}

function describeRequest(request: PageRequest) {
  const {id: _id, operation: _operation, ...values} = request;
  return Object.fromEntries(Object.entries(values).map(([name, value]) => [
    name,
    value instanceof Blob ? {mediaType: value.type, size: value.size} : value,
  ]));
}
