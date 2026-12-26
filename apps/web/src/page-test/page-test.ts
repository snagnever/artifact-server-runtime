import "./schemas-without-code.ts";

import {declaredCapabilities} from "../../../../src/core/artifact-runtime.js";
import {connectPage} from "../page-runtime/connection.ts";
import {createRuntime, openConnection} from "../page-runtime/page-client.ts";
import type {DocumentValue, JsonValue, PageDocument} from "../page-runtime/protocol.ts";
import {ChangeSignal} from "./change-signal.ts";
import {applyContentPolicy, applyReviewLimits} from "./review-limits.ts";
import {
  changesSchema,
  parseSettings,
  type SettingsChanges,
  type TestSettings,
} from "./settings.ts";
import {type ForeignChange, TestDocuments} from "./test-documents.ts";
import {TestPresence} from "./test-presence.ts";
import {TestQuestions} from "./test-questions.ts";
import {TestFiles} from "./test-files.ts";
import {openTestService, type TestCall, type TestState} from "./test-service.ts";

/*
 * The script that takes the place of `/.artifactserver/runtime.js` while an
 * agent tests a page on its own computer. It has the same functions, and it
 * answers them itself from `/.artifactserver/test.json`. It sends nothing to a
 * server.
 */

/** The functions of the agent that makes the test. */
interface PageTest {
  /** Each request of the page, from the oldest to the newest. */
  readonly calls: () => readonly TestCall[];
  /** Create, change, or delete a shared document as another person. */
  readonly changeAs: (visitorId: string, change: ForeignChange) => void;
  /** Change the answers or the failures while the page is open. */
  readonly configure: (changes: SettingsChanges) => void;
  /** Every document of the test, also those that the visitor cannot read. */
  readonly documents: () => readonly PageDocument[];
  /** Show another person who has the page open. Null removes the person. */
  readonly presentAs: (visitorId: string, state: DocumentValue | null) => void;
  /** Forget the documents and the questions. The next page starts with `test.json`. */
  readonly reset: () => void;
  /** Send an event from the page of another person. */
  readonly sendAs: (visitorId: string, topic: string, value: JsonValue) => void;
}

declare global {
  interface Window {
    artifactServerTest?: PageTest;
  }
}

/** The page needs its limits before its own scripts start. */
function readSettings(): TestSettings {
  const request = new XMLHttpRequest();
  const script = document.currentScript;
  const address = script instanceof HTMLScriptElement ? script.src : document.baseURI;
  request.open("GET", new URL("test.json", address), false);
  request.send();
  if (request.status !== 200) {
    throw new Error("The browser found no file test.json next to the test script.");
  }
  return parseSettings(request.responseText);
}

function readStorage(): Storage | null {
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

function startTest(): void {
  const settings = readSettings();
  const {declaration, visitor} = settings;
  const changed = new ChangeSignal();
  const storage = readStorage();
  const questions = new TestQuestions(settings, storage, () => state.settings.answers);
  const state: TestState = {
    calls: [],
    changed,
    documents: new TestDocuments(settings, storage, changed),
    files: new TestFiles(declaredCapabilities(declaration).files ?? null, visitor),
    presence: new TestPresence(settings, changed),
    questions,
    settings,
  };
  applyContentPolicy();
  // The public viewer shows the page at its own address, without these limits.
  if (visitor.role !== "public") applyReviewLimits();
  window.artifactServerTest = Object.freeze({
    calls: () => structuredClone(state.calls),
    changeAs: (visitorId: string, change: ForeignChange) =>
      state.documents.changeAs(visitorId, structuredClone(change)),
    configure: (changes: SettingsChanges) => {
      const {answers, failures} = changesSchema.parse(changes);
      state.settings = {
        ...state.settings,
        answers: {...state.settings.answers, ...answers},
        failures: failures ?? state.settings.failures,
      };
    },
    documents: () => state.documents.all,
    presentAs: (visitorId: string, value: DocumentValue | null) =>
      state.presence.presentAs(visitorId, structuredClone(value)),
    reset: () => {
      state.documents.reset();
      questions.reset();
    },
    sendAs: (visitorId: string, topic: string, value: JsonValue) =>
      state.presence.sendAs(visitorId, topic, structuredClone(value)),
  });
  window.artifactServer = createRuntime(
    openConnection((port) => {
      connectPage(port, (send) => openTestService(state, send));
    }),
    (fileId) => state.files.urlOf(fileId),
  );
  console.info(
    `Page test: ${visitor.name} opened the page as ${visitor.role}. Each answer and each document is simulated.`,
  );
}

// Review and the public viewer show a page in a frame. There, a simulated
// answer would look like the answer of the server.
if (window.parent !== window) {
  console.error("Page test: this script does not work in a frame, and it must not be published.");
  window.artifactServer ??= createRuntime(openConnection(null), String);
} else if (window.artifactServerTest === undefined) {
  try {
    startTest();
  } catch (cause) {
    console.error(`Page test: test.json is not valid. ${cause instanceof Error ? cause.message : String(cause)}`);
    applyContentPolicy();
    applyReviewLimits();
    window.artifactServer = createRuntime(openConnection(null), String);
  }
}
