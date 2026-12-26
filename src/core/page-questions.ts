import type {Schema} from "effect";

/** What became of a question that a page asked. */
export const pageQuestionStates = {
  answered: "answered",
  canceled: "canceled",
  failed: "failed",
  /** The agent took the question. */
  reading: "reading",
  waiting: "waiting",
} as const;

/** One state of a question. */
export type PageQuestionState =
  (typeof pageQuestionStates)[keyof typeof pageQuestionStates];

/** One of the states that a question keeps. */
export type EndedQuestionState = Exclude<PageQuestionState, "reading" | "waiting">;

/** One question of a person in one artifact, with its answer. */
export interface PageQuestion {
  /** Null without an answer. */
  readonly answer: {
    readonly text: string;
    /** The parsed JSON of an answer with a schema. Null for other answers. */
    readonly value: Schema.Json;
  } | null;
  readonly createdAt: string;
  readonly id: string;
  /** The text that the page gave with the question, such as the ID of a row. */
  readonly reference: string | null;
  readonly state: PageQuestionState;
  readonly text: string;
}

/** One new question. The dispatch that carries it to the agent has the same ID. */
export interface OpenPageQuestion {
  readonly artifactId: string;
  readonly createdAt: string;
  readonly expiresAt: string;
  readonly id: string;
  readonly principalId: string;
}

/** Selects the questions of one person in one artifact. */
export interface PageQuestionOwner {
  readonly artifactId: string;
  readonly principalId: string;
}

/** The end of one question. It has no effect on a question that already ended. */
export interface EndPageQuestion {
  /** Null for each state other than `answered`. */
  readonly answerText: string | null;
  readonly expiresAt: string;
  readonly id: string;
  readonly state: EndedQuestionState;
}

/** One stored question with the facts that give its state. */
export interface StoredPageQuestion {
  /** The last sign of the agent. Null if the agent does not exist. */
  readonly agentLastSeenAt: string | null;
  readonly answerText: string | null;
  /** The content of the dispatch as JSON. Null if there is no dispatch. */
  readonly contentJson: string | null;
  readonly createdAt: string;
  readonly dispatchState: string | null;
  readonly id: string;
  /** Null while the question is open. */
  readonly state: EndedQuestionState | null;
}

/**
 * Persistent capabilities required by the questions of pages. No read returns
 * an expired question.
 */
export interface PageQuestionRepository {
  /** Delete each expired question together with its dispatch. */
  deleteExpired(now: string): Promise<void>;
  /** Delete a question that no agent got. */
  discard(id: string): Promise<void>;
  /** Returns false if the question is not open. */
  end(command: EndPageQuestion): Promise<boolean>;
  /** List the questions of one person from the oldest to the newest. */
  list(owner: PageQuestionOwner, now: string): Promise<readonly StoredPageQuestion[]>;
  /** Store a question. Returns false, and stores nothing, above a limit. */
  open(command: OpenPageQuestion, limits: PageQuestionLimits): Promise<boolean>;
}

/** The limits that the storage checks with the new question. */
export interface PageQuestionLimits {
  readonly maximumOpen: number;
  readonly maximumRecent: number;
  /** The start of the time in which `maximumRecent` counts. */
  readonly recentSince: string;
}

/** The most questions of one person in one artifact that wait for an answer. */
export const maximumOpenQuestions = 5;

/** The most questions that one person can send in one artifact in one hour. */
export const maximumQuestionsPerHour = 30;

/** The longest reference of a question. */
export const maximumReferenceCharacters = 200;

/** The largest question, and the largest schema of an answer, as UTF-8. */
export const maximumQuestionBytes = 16 * 1024;

/** The largest answer, as UTF-8. */
export const maximumAnswerBytes = 64 * 1024;
