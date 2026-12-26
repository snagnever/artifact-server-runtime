import {checkAnswer} from "../../../../src/application/question-answer.js";
import type {ReachableAgent} from "../page-runtime/agent-message.ts";
import {PageRequestRefused} from "../page-runtime/connection.ts";
import type {AskedQuestion} from "../page-runtime/protocol.ts";
import type {AcceptedQuestion, QuestionSource} from "../review/page-questions.ts";
import type {TestAnswers, TestSettings} from "./settings.ts";

type StoredQuestion = AskedQuestion & {readonly schemaText: string | null};

/** The agent that answers in the test. */
export const testAgent: ReachableAgent = {
  detail: "simulated",
  id: "agt_test",
  isMailbox: false,
  name: "Test agent",
};

/** The questions of the page, with the answers that the settings give. */
export class TestQuestions implements QuestionSource {
  readonly #answers: () => TestAnswers;
  readonly #storage: Storage | null;
  readonly #storageKey: string;
  readonly pauseMilliseconds = 100;
  /** The answer that did not match, so that the console names it one time. */
  #refusedAnswer: string | null = null;
  #questions: readonly StoredQuestion[] = [];

  constructor(
    {visitor}: TestSettings,
    storage: Storage | null,
    answers: () => TestAnswers,
  ) {
    this.#answers = answers;
    this.#storage = storage;
    this.#storageKey = `artifact-server-page-test-questions-${visitor.visitorId}`;
    // Only this class writes under its key.
    this.#questions = JSON.parse(storage?.getItem(this.#storageKey) ?? "[]");
  }

  async ask({reference, schema, text}: AcceptedQuestion): Promise<string> {
    const id = `dsp_test_${this.#questions.length + 1}`;
    this.#keep([...this.#questions, {
      answer: null,
      createdAt: new Date().toISOString(),
      id,
      reference,
      schemaText: schema === null ? null : JSON.stringify(schema),
      state: "waiting",
      text,
    }]);
    return id;
  }

  async cancel(questionId: string): Promise<void> {
    if (!this.#questions.some(({id}) => id === questionId)) {
      throw new PageRequestRefused("invalid_request");
    }
    this.#keep(this.#questions.map((question) =>
      question.id === questionId && question.state === "waiting"
        ? {...question, state: "canceled"}
        : question
    ));
  }

  async findAgents(): Promise<readonly ReachableAgent[]> {
    return [testAgent];
  }

  async list(): Promise<readonly AskedQuestion[]> {
    this.#keep(this.#questions.map((question) => this.#answer(question)));
    return this.#questions.map(({schemaText: _schemaText, ...question}) => question);
  }

  /** The questions continue after a reload of the page, as they do on the server. */
  #keep(questions: readonly StoredQuestion[]): void {
    this.#questions = questions;
    this.#storage?.setItem(this.#storageKey, JSON.stringify(questions));
  }

  /** Forget the questions. */
  reset(): void {
    this.#storage?.removeItem(this.#storageKey);
  }

  #answer(question: StoredQuestion): StoredQuestion {
    const {agent: text} = this.#answers();
    if (text === null || question.state !== "waiting") return question;
    const check = checkAnswer(question.schemaText, text);
    if ("value" in check) {
      return {...question, answer: {text, value: check.value}, state: "answered"};
    }
    if (this.#refusedAnswer !== text) {
      this.#refusedAnswer = text;
      console.warn(
        `Page test: the question still waits, because answers.agent is not a valid answer. ${check.problem}`,
      );
    }
    return question;
  }
}
