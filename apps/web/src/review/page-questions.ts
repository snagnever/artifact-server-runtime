import {maximumOpenQuestions, maximumQuestionBytes} from
  "../../../../src/core/page-questions.js";
import {findSchemaProblem} from "../../../../src/application/question-answer.js";
import type {ReachableAgent} from "../page-runtime/agent-message.ts";
import type {ConfirmationAnswer, PageConfirmations} from "../page-runtime/confirmations.ts";
import {type PageRequest, PageRequestRefused} from "../page-runtime/connection.ts";
import type {
  AgentAnswer,
  AskedQuestion,
  DocumentValue,
} from "../page-runtime/protocol.ts";

/** A question that the person accepted. */
export interface AcceptedQuestion {
  readonly agentId: string;
  readonly reference: string | null;
  readonly schema: DocumentValue | null;
  readonly text: string;
}

/** How the questions of one page reach the server. */
export interface QuestionSource {
  /** Returns the ID. A repeated key sends the question one time only. */
  readonly ask: (question: AcceptedQuestion, idempotencyKey: string) => Promise<string>;
  readonly cancel: (questionId: string) => Promise<void>;
  /** The connected agents that work for the person. */
  readonly findAgents: () => Promise<readonly ReachableAgent[]>;
  readonly list: () => Promise<readonly AskedQuestion[]>;
  /** The time between two reads while a question is open. */
  readonly pauseMilliseconds: number;
}

type AskRequest = Extract<PageRequest, {operation: "agent.ask"}>;

/** The codes of a failed read that can succeed later. */
const passingCodes = new Set(["failed", "rate_limited"]);

const pause = (milliseconds: number): Promise<void> =>
  new Promise((resolve) => {
    window.setTimeout(resolve, milliseconds);
  });

function isOpen({state}: AskedQuestion): boolean {
  return state === "reading" || state === "waiting";
}

/**
 * The questions that one open page asks. A question continues on the server
 * when the page closes, and `list` then returns its answer.
 */
export class PageQuestions {
  /** The ID of each call that waits. Null until the server has the question. */
  readonly #calls = new Map<number, string | null>();
  readonly #canceled = new Set<number>();
  #closed = false;
  /** One read for all calls that wait. */
  #read: Promise<readonly AskedQuestion[]> | null = null;
  readonly #source: QuestionSource;

  constructor(source: QuestionSource) {
    this.#source = source;
  }

  /** Show the question to the person, and wait for the answer of the agent. */
  async ask(
    {question, reference, schema, text}: AskRequest,
    confirmations: PageConfirmations,
  ): Promise<AgentAnswer> {
    if (this.#calls.has(question)) throw new PageRequestRefused("invalid_request");
    const schemaText = schema === undefined ? null : JSON.stringify(schema);
    if (
      new TextEncoder().encode(text).byteLength > maximumQuestionBytes ||
      (schemaText !== null && findSchemaProblem(schemaText) !== null)
    ) {
      throw new PageRequestRefused("invalid_request");
    }
    this.#calls.set(question, null);
    try {
      const id = await this.#confirm(
        {question, reference: reference ?? null, schema: schema ?? null, text},
        confirmations,
      );
      this.#calls.set(question, id);
      if (this.#canceled.has(question)) await this.#source.cancel(id);
      return await this.#waitFor(id);
    } finally {
      this.#calls.delete(question);
      this.#canceled.delete(question);
    }
  }

  /** Cancel the call with this number, or the stored question with this ID. */
  async cancel(
    question: number | string,
    confirmations: PageConfirmations,
  ): Promise<void> {
    if (!Number.isInteger(question)) {
      await this.#source.cancel(String(question));
      return;
    }
    const call = Number(question);
    const id = this.#calls.get(call);
    // The call ended before the cancellation arrived.
    if (id === undefined) return;
    this.#canceled.add(call);
    if (id === null) confirmations.withdraw();
    else await this.#source.cancel(id);
  }

  list(): Promise<readonly AskedQuestion[]> {
    return this.#source.list();
  }

  close(): void {
    this.#closed = true;
  }

  /** Returns the ID of the question that the person sent. */
  async #confirm(
    {question, reference, schema, text}: Omit<AcceptedQuestion, "agentId"> & {
      readonly question: number;
    },
    confirmations: PageConfirmations,
  ): Promise<string> {
    // A second question is refused before Review reads the agents.
    if (confirmations.isOpen) throw new PageRequestRefused("conflict");
    const [agents, questions] = await Promise.all([
      this.#source.findAgents(),
      this.#source.list(),
    ]);
    if (questions.filter(isOpen).length >= maximumOpenQuestions) {
      throw new PageRequestRefused("limit_reached");
    }
    if (this.#canceled.has(question)) throw new PageRequestRefused("unavailable");
    let sentId: string | null = null;
    // A second attempt after a lost answer must not send the question again.
    const idempotencyKeys = new Map<string, string>();
    await confirmations.confirm("questions", {
      kind: "agentQuestion",
      question: {
        agents,
        findAgents: () => this.#source.findAgents(),
        schema: schema === null ? null : JSON.stringify(schema, null, 2),
        send: async (agentId): Promise<ConfirmationAnswer | null> => {
          const key = idempotencyKeys.get(agentId) ?? crypto.randomUUID();
          idempotencyKeys.set(agentId, key);
          try {
            sentId = await this.#source.ask({agentId, reference, schema, text}, key);
            return {result: {sent: true}};
          } catch (cause) {
            return cause instanceof PageRequestRefused && cause.code === "rate_limited"
              ? {code: cause.code}
              : null;
          }
        },
        text,
      },
    });
    if (sentId === null) throw new PageRequestRefused("failed");
    return sentId;
  }

  async #waitFor(id: string): Promise<AgentAnswer> {
    if (this.#closed) throw new PageRequestRefused("unavailable");
    const question = (await this.#readNext())?.find((candidate) => candidate.id === id);
    if (question === undefined || isOpen(question)) return this.#waitFor(id);
    if (question.answer === null) {
      throw new PageRequestRefused(question.state === "canceled" ? "declined" : "failed");
    }
    return {id, reference: question.reference, ...question.answer};
  }

  /** Read the questions after a pause. Null if the read can succeed later. */
  async #readNext(): Promise<readonly AskedQuestion[] | null> {
    this.#read ??= this.#readSoon();
    try {
      return await this.#read;
    } catch (cause) {
      if (cause instanceof PageRequestRefused && !passingCodes.has(cause.code)) throw cause;
      return null;
    }
  }

  async #readSoon(): Promise<readonly AskedQuestion[]> {
    await pause(this.#source.pauseMilliseconds);
    this.#read = null;
    return this.#source.list();
  }
}
