import {checkAnswer} from "../../../../src/application/question-answer.js";
import type {ReachableAgent} from "../page-runtime/agent-message.ts";
import {PageRequestRefused} from "../page-runtime/connection.ts";
import type {AskedQuestion} from "../page-runtime/protocol.ts";
import type {AcceptedQuestion, QuestionSource} from "../review/page-questions.ts";
import type {TestAnswers} from "./settings.ts";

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
  readonly pauseMilliseconds = 100;
  /** The answer that did not match, so that the console names it one time. */
  #refusedAnswer: string | null = null;
  #questions: readonly StoredQuestion[] = [];

  constructor(answers: () => TestAnswers) {
    this.#answers = answers;
  }

  async ask({schema, text}: AcceptedQuestion): Promise<string> {
    const id = `dsp_test_${this.#questions.length + 1}`;
    this.#questions = [...this.#questions, {
      answer: null,
      createdAt: new Date().toISOString(),
      id,
      schemaText: schema === null ? null : JSON.stringify(schema),
      state: "waiting",
      text,
    }];
    return id;
  }

  async cancel(questionId: string): Promise<void> {
    if (!this.#questions.some(({id}) => id === questionId)) {
      throw new PageRequestRefused("invalid_request");
    }
    this.#questions = this.#questions.map((question) =>
      question.id === questionId && question.state === "waiting"
        ? {...question, state: "canceled"}
        : question
    );
  }

  async findAgents(): Promise<readonly ReachableAgent[]> {
    return [testAgent];
  }

  async list(): Promise<readonly AskedQuestion[]> {
    this.#questions = this.#questions.map((question) => this.#answer(question));
    return this.#questions.map(({schemaText: _schemaText, ...question}) => question);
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
