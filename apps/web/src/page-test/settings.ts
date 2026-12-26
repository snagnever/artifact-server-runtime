import {z} from "zod";

import {
  parseRuntimeDeclaration,
  runtimeArtifactId,
} from "../../../../src/application/runtime-declaration.js";
import type {RuntimeDeclaration} from "../../../../src/core/artifact-runtime.js";
import {collectionPathPattern, documentIdPattern} from "../../../../src/core/collection-path.js";
import type {PageRequest} from "../page-runtime/connection.ts";
import type {JsonValue, PageErrorCode} from "../page-runtime/protocol.ts";
import {runRule} from "./rules.ts";

const errorCodes = [
  "access_denied",
  "conflict",
  "consent_required",
  "declined",
  "failed",
  "file_refused",
  "invalid_request",
  "limit_reached",
  "not_declared",
  "not_found",
  "quota_exceeded",
  "rate_limited",
  "too_large",
  "unavailable",
] as const satisfies readonly PageErrorCode[];

/** Each operation that a page can request. The type finds a missing one. */
const operationNames = {
  "agent.ask": "agent.ask",
  "agent.cancel": "agent.cancel",
  "agent.questions": "agent.questions",
  "agent.send": "agent.send",
  capabilities: "capabilities",
  "comments.open": "comments.open",
  "comments.propose": "comments.propose",
  delete: "delete",
  "device.listen": "device.listen",
  "device.recordAudio": "device.recordAudio",
  "device.request": "device.request",
  "device.takePhoto": "device.takePhoto",
  "device.unwatchMotion": "device.unwatchMotion",
  "device.watchMotion": "device.watchMotion",
  "downloads.save": "downloads.save",
  "events.send": "events.send",
  "files.delete": "files.delete",
  "files.list": "files.list",
  "files.upload": "files.upload",
  get: "get",
  "interface.open": "interface.open",
  list: "list",
  merge: "merge",
  "presence.set": "presence.set",
  "presence.start": "presence.start",
  "presence.stop": "presence.stop",
  "profile.find": "profile.find",
  "profile.get": "profile.get",
  "profile.me": "profile.me",
  "projectFiles.list": "projectFiles.list",
  "projectFiles.read": "projectFiles.read",
  "publish.save": "publish.save",
  query: "query",
  set: "set",
  unwatch: "unwatch",
  watch: "watch",
  whoami: "whoami",
} as const satisfies {readonly [Name in PageRequest["operation"]]: Name};

const visitorId = z.string().regex(documentIdPattern);

const answersSchema = z.object({
  /** What the agent answers to each question. With null, the questions wait. */
  agent: z.string().trim().min(1).nullable().exactOptional(),
  /** Whether the person allows the data and the capabilities. */
  consent: z.boolean().exactOptional(),
  /** Whether the person allows the page to read the email address. */
  email: z.boolean().exactOptional(),
  /** The capabilities whose confirmations the person refuses. */
  refuse: z.array(z.enum([
    "agent",
    "comments",
    "device",
    "downloads",
    "publish",
    "questions",
  ])).exactOptional(),
  /** What the person says after a request for speech. */
  speech: z.string().trim().min(1).exactOptional(),
}).strict();

/** The answers of the person to the questions of Review. */
export type TestAnswers = Required<z.infer<typeof answersSchema>>;

const defaultAnswers: TestAnswers = {
  agent: "This is a test answer.",
  consent: true,
  email: true,
  refuse: [],
  speech: "This is a test sentence.",
};

const failuresSchema = z.partialRecord(z.enum(operationNames), z.enum(errorCodes));

const settingsSchema = z.object({
  answers: answersSchema.default({}),
  declaration: z.custom<JsonValue>((value) => value !== undefined, "The declaration is missing."),
  documents: z.array(z.object({
    author: visitorId.optional(),
    collection: z.string().regex(collectionPathPattern),
    id: z.string().regex(documentIdPattern),
    scope: z.enum(["personal", "shared"]).default("shared"),
    value: z.record(z.string(), z.custom<JsonValue>()),
  }).strict()).default([]),
  /** The operations that fail, with the code that the page gets. */
  failures: failuresSchema.default({}),
  people: z.array(z.object({
    name: z.string().min(1),
    visitorId,
  }).strict()).default([]),
  /** The other artifacts of the project that the person can open. */
  projectFiles: z.array(z.object({
    artifactId: z.string().regex(runtimeArtifactId),
    files: z.array(z.object({
      mediaType: z.string().min(1).default("text/plain"),
      path: z.string().min(1),
      text: z.string(),
    }).strict()),
    name: z.string().min(1).default("Test artifact"),
  }).strict()).default([]),
  visitor: z.object({
    email: z.string().default("visitor@example.com"),
    name: z.string().min(1).default("Test Visitor"),
    role: z.enum(["manager", "member", "public"]).default("member"),
    visitorId: visitorId.default("vis_test"),
  }).strict().prefault({}),
}).strict();

/** The part of the settings that a test can change while the page is open. */
export const changesSchema = z.object({
  answers: answersSchema.exactOptional(),
  failures: failuresSchema.exactOptional(),
}).strict();

/** Other answers or failures. New failures replace the earlier ones. */
export type SettingsChanges = z.infer<typeof changesSchema>;

/** What `test.json` says about the person, the data, and the answers. */
export type TestSettings =
  & Omit<z.infer<typeof settingsSchema>, "answers" | "declaration">
  & {readonly answers: TestAnswers; readonly declaration: RuntimeDeclaration};

/** One document that exists before the page opens. */
export type SeededDocument = TestSettings["documents"][number];

/** Read the settings, and check the declaration as the server does. */
export function parseSettings(text: string): TestSettings {
  const settings = settingsSchema.parse(JSON.parse(text));
  const {declaration} = runRule(parseRuntimeDeclaration(settings.declaration));
  return {...settings, answers: {...defaultAnswers, ...settings.answers}, declaration};
}
