import {createHash} from "node:crypto";

import {Context, DateTime, Effect, Layer} from "effect";

import {
  type AgentDispatchFailure,
  AgentDispatchService,
  type ConnectedRegisteredAgent,
} from "./agent-dispatch.js";
import type {ApplicationClock} from "./application-clock.js";
import {
  ArtifactCapabilityService,
  type CapabilityCommand,
  type CapabilityFailure,
} from "./artifact-capability.js";
import {ArtifactVisibilityService} from "./artifact-visibility.js";
import {parseIdempotencyKey} from "./idempotency-key.js";
import {type AnswerCheck, checkAnswer, findSchemaProblem} from "./question-answer.js";
import {
  AgentNotFound,
  type ArtifactRepositoryFailure,
  AuthorizationDenied,
  DataRateLimited,
  DispatchStateConflict,
  type IdentityRepositoryFailure,
  InvalidCapabilityRequest,
  InvalidDispatch,
  VersionNotFound,
} from "../core/errors.js";
import {isInteractiveSessionPrincipal, type Principal} from "../core/identity.js";
import {
  agentDispatchKinds,
  type AgentDispatchRecord,
  agentDispatchStates,
  type PageQuestionContent,
} from "../core/model.js";
import {
  type EndedQuestionState,
  maximumAnswerBytes,
  maximumOpenQuestions,
  maximumQuestionBytes,
  maximumQuestionsPerHour,
  type PageQuestion,
  type PageQuestionRepository,
  type PageQuestionState,
  pageQuestionStates,
  type StoredPageQuestion,
} from "../core/page-questions.js";
import {agentUnavailableStalenessMilliseconds} from "../core/publishing-limits.js";

/** Input for a question that a page wrote and the person accepted. */
export interface AskPageQuestionCommand extends CapabilityCommand {
  /** The agent that the person selected. */
  readonly agentId: string;
  readonly idempotencyKey: string;
  /** A text for the page alone, such as the ID of a row. */
  readonly reference: string | null;
  /** The JSON Schema of the answer as text. Null accepts each text. */
  readonly schemaJson: string | null;
  readonly text: string;
  /** The version that the page belongs to. */
  readonly versionId: string;
}

/** Selects one question of the person in the browser session. */
export interface CancelPageQuestionCommand extends CapabilityCommand {
  readonly questionId: string;
}

/** The answer of an agent to the question that it took. */
export interface AnswerPageQuestionCommand {
  readonly dispatchId: string;
  readonly principal: Principal;
  readonly text: string;
}

/** Persistence, time, and people that the questions need. */
export interface PageQuestionDependencies {
  readonly clock: ApplicationClock;
  /** Count each person that the installation knows, also an inactive one. */
  readonly countMembers: Effect.Effect<number, IdentityRepositoryFailure>;
  readonly repository: {
    readonly [Operation in keyof PageQuestionRepository]: (
      ...input: Parameters<PageQuestionRepository[Operation]>
    ) => Effect.Effect<
      Awaited<ReturnType<PageQuestionRepository[Operation]>>,
      ArtifactRepositoryFailure
    >;
  };
}

/** Expected failures of the questions of a page. */
export type PageQuestionFailure =
  | AgentDispatchFailure
  | CapabilityFailure
  | DataRateLimited
  | IdentityRepositoryFailure
  | InvalidCapabilityRequest
  | VersionNotFound;

interface PageQuestionOperations {
  /** List the connected agents that work for the person. */
  readonly agents: (
    command: CapabilityCommand,
  ) => Effect.Effect<readonly ConnectedRegisteredAgent[], PageQuestionFailure>;
  /** Store the answer of the agent that has the question. */
  readonly answer: (
    command: AnswerPageQuestionCommand,
  ) => Effect.Effect<AgentDispatchRecord, PageQuestionFailure>;
  /** Send an accepted question. Returns its ID. */
  readonly ask: (
    command: AskPageQuestionCommand,
  ) => Effect.Effect<string, PageQuestionFailure>;
  /** Cancel a question. This does nothing if the question already ended. */
  readonly cancel: (
    command: CancelPageQuestionCommand,
  ) => Effect.Effect<void, PageQuestionFailure>;
  /**
   * End a question that the agent took and cannot answer. Returns null if the
   * dispatch is not such a question.
   */
  readonly fail: (
    command: Omit<AnswerPageQuestionCommand, "text">,
  ) => Effect.Effect<AgentDispatchRecord | null, PageQuestionFailure>;
  /** List the questions of the person in this artifact. */
  readonly list: (
    command: CapabilityCommand,
  ) => Effect.Effect<readonly PageQuestion[], PageQuestionFailure>;
}

/** How long a question stays after its end. */
const endedHours = 24;
/** A question without an end stays for this time, for example after a restart. */
const openHours = 48;
/** The time that the server needs to give a new question to the mailbox. */
const dispatchMilliseconds = 60_000;

/**
 * Carries the question of a page to an agent of the person, and the answer
 * back. The server calls no model.
 */
export class PageQuestionService extends Context.Service<
  PageQuestionService,
  PageQuestionOperations
>()("artifact-server/application/PageQuestionService") {
  static readonly layer = (
    {clock, countMembers, repository}: PageQuestionDependencies,
  ): Layer.Layer<
    PageQuestionService,
    never,
    AgentDispatchService | ArtifactCapabilityService | ArtifactVisibilityService
  > =>
    Layer.effect(
      PageQuestionService,
      Effect.gen(function*() {
        const {requireCapability} = yield* ArtifactCapabilityService;
        const dispatches = yield* AgentDispatchService;
        const visibility = yield* ArtifactVisibilityService;

        /** Only a person can ask, and each person reads only their questions. */
        const requirePerson = Effect.fnUntraced(function*(command: CapabilityCommand) {
          if (!isInteractiveSessionPrincipal(command.principal)) {
            return yield* new AuthorizationDenied({
              message: "Only a person in a browser session can use the questions of a page.",
            });
          }
          const {artifact} = yield* requireCapability(command, "questions");
          return artifact;
        });

        const end = Effect.fnUntraced(function*(
          id: string,
          state: EndedQuestionState,
          answerText: string | null = null,
        ) {
          const expiresAt = DateTime.formatIso(
            DateTime.add(yield* clock.now, {hours: endedHours}),
          );
          return yield* repository.end({answerText, expiresAt, id, state});
        });

        /** Read the questions, and keep the end of each one that ended now. */
        const readQuestions = Effect.fnUntraced(function*(
          artifactId: string,
          principalId: string,
        ) {
          const now = yield* clock.now;
          const readTime = DateTime.formatIso(now);
          yield* repository.deleteExpired(readTime);
          const stored = yield* repository.list({artifactId, principalId}, readTime);
          const questions = stored.map((question) =>
            questionOf(question, DateTime.toEpochMillis(now))
          );
          for (const [index, question] of questions.entries()) {
            if (stored[index]?.state === null && isEnded(question.state)) {
              yield* end(question.id, question.state);
            }
          }
          return questions;
        });

        /** Agents with another identity can belong to another person. */
        const listOwnAgents = Effect.fnUntraced(function*(principal: Principal) {
          const agents = yield* dispatches.listAgents({principal});
          if (agents.every(({agent}) => agent.principalId === principal.id)) return agents;
          return (yield* countMembers) === 1
            ? agents
            : agents.filter(({agent}) => agent.principalId === principal.id);
        });

        const agents = Effect.fn("PageQuestionService.agents")(
          function*(command: CapabilityCommand) {
            yield* requirePerson(command);
            return (yield* listOwnAgents(command.principal))
              .filter(({connected}) => connected);
          },
        );

        const ask = Effect.fn("PageQuestionService.ask")(function*(
          command: AskPageQuestionCommand,
        ): Effect.fn.Return<string, PageQuestionFailure> {
          const {agentId, principal, reference, schemaJson, versionId} = command;
          const artifact = yield* requirePerson(command);
          const idempotencyKey = yield* parseIdempotencyKey(command.idempotencyKey);
          const text = command.text.trim();
          if (text === "" || Buffer.byteLength(text, "utf8") > maximumQuestionBytes) {
            return yield* new InvalidCapabilityRequest({
              message:
                `A question must have between 1 and ${maximumQuestionBytes} bytes.`,
            });
          }
          const problem = schemaJson === null ? null : findSchemaProblem(schemaJson);
          if (problem !== null) {
            return yield* new InvalidCapabilityRequest({message: problem});
          }
          const saved = yield* visibility.findVersionOf(artifact, versionId);
          if (saved === null) {
            return yield* new VersionNotFound({
              message: "The saved version does not exist on this artifact.",
            });
          }
          const now = yield* clock.now;
          const id = questionId(artifact.id, principal.id, idempotencyKey);
          const questions = yield* readQuestions(artifact.id, principal.id);
          const isRepeated = questions.some((question) => question.id === id);
          const agent = (yield* listOwnAgents(principal))
            .find((candidate) => candidate.agent.id === agentId);
          if (
            !isRepeated &&
            (agent === undefined || !isReachable(
              agent.agent.lastSeenAt,
              DateTime.toEpochMillis(now),
            ))
          ) {
            return yield* new AgentNotFound({
              message: "No agent of this person with this ID is connected.",
            });
          }
          if (!isRepeated && !(yield* repository.open({
            artifactId: artifact.id,
            createdAt: DateTime.formatIso(now),
            expiresAt: DateTime.formatIso(DateTime.add(now, {hours: openHours})),
            id,
            principalId: principal.id,
          }, {
            maximumOpen: maximumOpenQuestions,
            maximumRecent: maximumQuestionsPerHour,
            recentSince: DateTime.formatIso(DateTime.subtract(now, {hours: 1})),
          }))) {
            return yield* new DataRateLimited({
              message:
                `One person can have ${maximumOpenQuestions} open questions in an artifact and can send ${maximumQuestionsPerHour} questions in one hour.`,
              retryAfterSeconds: 60,
            });
          }
          const sent = dispatches.sendPageMessage({
            agentId,
            content: {
              artifactId: artifact.id,
              artifactName: artifact.name,
              kind: agentDispatchKinds.pageQuestion,
              reference,
              schemaJson,
              text,
              versionId: saved.version.id,
              versionNumber: saved.version.number,
            },
            dispatchId: id,
            idempotencyKey: id,
            principal,
            projectId: artifact.projectId,
          });
          // A question that no agent got must not count as open.
          yield* isRepeated
            ? sent
            : sent.pipe(Effect.tapError(() => repository.discard(id)));
          return id;
        });

        const cancel = Effect.fn("PageQuestionService.cancel")(
          function*(command: CancelPageQuestionCommand) {
            const {principal, questionId: id} = command;
            const artifact = yield* requirePerson(command);
            const question = (yield* readQuestions(artifact.id, principal.id))
              .find((candidate) => candidate.id === id);
            if (question === undefined) {
              return yield* new InvalidCapabilityRequest({
                message: "This person has no question with this ID in the artifact.",
              });
            }
            if (isEnded(question.state)) return null;
            yield* end(id, pageQuestionStates.canceled);
            // An agent that already took the question gets a refusal at its answer.
            yield* dispatches.cancelDispatch({
              dispatchId: id,
              principal,
              projectId: artifact.projectId,
            }).pipe(
              Effect.catchTags({
                AgentDispatchNotFound: () => Effect.succeed(null),
                DispatchStateConflict: () => Effect.succeed(null),
              }),
            );
            return null;
          },
        );

        const list = Effect.fn("PageQuestionService.list")(
          function*(command: CapabilityCommand) {
            const artifact = yield* requirePerson(command);
            return yield* readQuestions(artifact.id, command.principal.id);
          },
        );

        const requireReceived = Effect.fnUntraced(function*(
          command: Omit<AnswerPageQuestionCommand, "text">,
        ) {
          const dispatch = yield* dispatches.getReceivedDispatch(command);
          const {content} = dispatch;
          return content?.kind === agentDispatchKinds.pageQuestion
            ? {content, dispatch}
            : null;
        });

        const answer = Effect.fn("PageQuestionService.answer")(function*(
          command: AnswerPageQuestionCommand,
        ): Effect.fn.Return<AgentDispatchRecord, PageQuestionFailure> {
          const received = yield* requireReceived(command);
          if (received === null) {
            return yield* new InvalidDispatch({
              message: "Only a page_question takes an answer. Use delivered or failed for this item.",
            });
          }
          const {content, dispatch} = received;
          if (dispatch.state === agentDispatchStates.queued) {
            return yield* new DispatchStateConflict({
              message:
                "The claim of this question ended. Claim it again, then answer it. To have more time than 5 minutes, report it delivered before you answer.",
            });
          }
          const text = command.text.trim();
          if (text === "" || Buffer.byteLength(text, "utf8") > maximumAnswerBytes) {
            return yield* new InvalidDispatch({
              message: `An answer must have between 1 and ${maximumAnswerBytes} bytes.`,
            });
          }
          const check = checkAnswer(content.schemaJson, text);
          if ("problem" in check) {
            return yield* new InvalidDispatch({
              message: `${check.problem} The question is still open, so you can answer again.`,
            });
          }
          const isOpen = dispatch.state === agentDispatchStates.claimed ||
            dispatch.state === agentDispatchStates.addressed;
          if (!isOpen || !(yield* end(dispatch.id, pageQuestionStates.answered, text))) {
            return yield* new DispatchStateConflict({
              message:
                "This question takes no answer now. The person canceled it, or it already has an answer or a failure.",
            });
          }
          return yield* closeClaim(command.principal, dispatch);
        });

        const fail = Effect.fn("PageQuestionService.fail")(
          function*(command: Omit<AnswerPageQuestionCommand, "text">) {
            const received = yield* requireReceived(command);
            if (received?.dispatch.state !== agentDispatchStates.addressed) return null;
            if (!(yield* end(received.dispatch.id, pageQuestionStates.failed))) {
              return yield* new DispatchStateConflict({
                message: "This question already ended.",
              });
            }
            return received.dispatch;
          },
        );

        /** Let the agent claim its next item after an answer. */
        const closeClaim = Effect.fnUntraced(function*(
          principal: Principal,
          dispatch: AgentDispatchRecord,
        ) {
          if (dispatch.state !== agentDispatchStates.claimed) return dispatch;
          return yield* dispatches.reportDelivered({
            agentId: dispatch.agentId,
            dispatchId: dispatch.id,
            principal,
          }).pipe(
            // The answer is stored, so the end of the claim has no effect on it.
            Effect.catchTag("DispatchStateConflict", () => Effect.succeed(dispatch)),
          );
        });

        return PageQuestionService.of({agents, answer, ask, cancel, fail, list});
      }),
    );
}

/** A repeated request gets the same question. */
function questionId(artifactId: string, principalId: string, idempotencyKey: string): string {
  const digest = createHash("sha256")
    .update(JSON.stringify([artifactId, principalId, idempotencyKey]))
    .digest("hex");
  return `dsp_${digest.slice(0, 32)}`;
}

function isEnded(state: PageQuestionState): state is EndedQuestionState {
  return state !== pageQuestionStates.reading && state !== pageQuestionStates.waiting;
}

function isReachable(lastSeenAt: string, now: number): boolean {
  return Date.parse(lastSeenAt) >= now - agentUnavailableStalenessMilliseconds;
}

/** Describe a stored question for its page. */
function questionOf(stored: StoredPageQuestion, now: number): PageQuestion {
  const {answerText, createdAt, id} = stored;
  const content = readContent(stored.contentJson);
  const check: AnswerCheck = answerText === null
    ? {value: null}
    : checkAnswer(content?.schemaJson ?? null, answerText);
  return {
    answer: answerText === null
      ? null
      : {text: answerText, value: "value" in check ? check.value : null},
    createdAt,
    id,
    reference: content?.reference ?? null,
    state: stateOf(stored, now),
    text: content?.text ?? "",
  };
}

function readContent(
  contentJson: string | null,
): Pick<PageQuestionContent, "reference" | "schemaJson" | "text"> | null {
  return contentJson === null ? null : JSON.parse(contentJson);
}

/** Find the state from the dispatch and from the last sign of the agent. */
function stateOf(
  {agentLastSeenAt, createdAt, dispatchState, state}: StoredPageQuestion,
  now: number,
): PageQuestionState {
  if (state !== null) return state;
  if (dispatchState === null) {
    return Date.parse(createdAt) >= now - dispatchMilliseconds
      ? pageQuestionStates.waiting
      : pageQuestionStates.failed;
  }
  if (dispatchState === agentDispatchStates.canceled) return pageQuestionStates.canceled;
  if (
    dispatchState === agentDispatchStates.failed ||
    agentLastSeenAt === null || !isReachable(agentLastSeenAt, now)
  ) {
    return pageQuestionStates.failed;
  }
  return dispatchState === agentDispatchStates.queued
    ? pageQuestionStates.waiting
    : pageQuestionStates.reading;
}
