import {PageRequestRefused} from "./connection.ts";
import type {ProposedAgentMessage, ProposedAgentQuestion} from "./agent-message.ts";
import type {ProposedComment} from "./comments.ts";
import type {OfferedDownload} from "./downloads.ts";
import type {ProposedPublication} from "./publication.ts";
import type {DeviceUse, PageErrorCode, PageResult} from "./protocol.ts";

/** One use of the device that a page asks for. */
export type DeviceTask =
  | {readonly kind: "motion" | "photo"}
  | {readonly kind: "permissions"; readonly names: readonly DeviceUse[]}
  | {readonly kind: "recording"; readonly maximumSeconds: number}
  | {readonly kind: "speech"; readonly language: string | null};

/** What the application shows to the person before it acts for the page. */
export type PageQuestion =
  | DeviceTask
  | {readonly kind: "agentMessage"; readonly message: ProposedAgentMessage}
  | {readonly kind: "agentQuestion"; readonly question: ProposedAgentQuestion}
  | {readonly comment: ProposedComment; readonly kind: "comment"}
  | {readonly file: OfferedDownload; readonly kind: "download"}
  | {readonly address: URL; readonly kind: "link"}
  | {readonly kind: "publication"; readonly publication: ProposedPublication};

/** The result that the person accepted, or the reason that the page gets. */
export type ConfirmationAnswer =
  | {readonly code: PageErrorCode}
  | {readonly result: PageResult};

/** A question that waits for the person. */
export interface OpenConfirmation {
  readonly answer: (answer: ConfirmationAnswer) => void;
  /** A new number for each question, so that two equal ones are not the same. */
  readonly id: number;
  readonly question: PageQuestion;
}

const maximumRefusals = 3;

/**
 * Ask the person before each action of a page. Only one confirmation can be
 * open. After three refusals in a row, a capability is refused without a
 * question. Create a new object when the person opens an artifact.
 */
export class PageConfirmations {
  #close: (() => void) | null = null;
  #lastId = 0;
  readonly #refusals = new Map<string, number>();
  readonly #show: (open: OpenConfirmation | null) => void;

  constructor(show: (open: OpenConfirmation | null) => void) {
    this.#show = show;
  }

  /** Whether a confirmation waits for the person. */
  get isOpen(): boolean {
    return this.#close !== null;
  }

  /** Resolve with the accepted result. Each other end is a refused request. */
  async confirm(
    capability: "agent" | "comments" | "device" | "downloads" | "links" | "publish" | "questions",
    question: PageQuestion,
  ): Promise<PageResult> {
    if (this.isOpen) throw new PageRequestRefused("conflict");
    const refusals = this.#refusals.get(capability) ?? 0;
    if (refusals >= maximumRefusals) throw new PageRequestRefused("declined");
    const answer = await new Promise<ConfirmationAnswer>((resolve) => {
      // The preview closed, so the person gave no answer.
      this.#close = () => resolve({code: "unavailable"});
      this.#lastId += 1;
      this.#show({answer: resolve, id: this.#lastId, question});
    });
    this.#close = null;
    this.#show(null);
    if ("result" in answer) {
      this.#refusals.delete(capability);
      return answer.result;
    }
    if (answer.code === "declined") this.#refusals.set(capability, refusals + 1);
    throw new PageRequestRefused(answer.code);
  }

  /** Remove the confirmation of a page that closed. */
  withdraw(): void {
    this.#close?.();
  }
}
