import {PageRequestRefused} from "./connection.ts";
import type {OfferedDownload} from "./downloads.ts";

/** What the application shows to the person before it acts for the page. */
export interface PageConfirmation {
  readonly capability: "downloads";
  readonly file: OfferedDownload;
}

/** A confirmation that waits for the person. */
export interface OpenConfirmation {
  readonly answer: (accepted: boolean) => void;
  readonly confirmation: PageConfirmation;
}

const maximumRefusals = 3;

/**
 * Ask the person before each action of a page. Only one confirmation can be
 * open. After three refusals in a row, a capability is refused without a
 * question. Create a new object when the person opens an artifact.
 */
export class PageConfirmations {
  #close: (() => void) | null = null;
  readonly #refusals = new Map<PageConfirmation["capability"], number>();
  readonly #show: (open: OpenConfirmation | null) => void;

  constructor(show: (open: OpenConfirmation | null) => void) {
    this.#show = show;
  }

  /** Whether a confirmation waits for the person. */
  get isOpen(): boolean {
    return this.#close !== null;
  }

  /** Resolve after the person accepted. Each other end is a refused request. */
  async confirm(confirmation: PageConfirmation): Promise<void> {
    const {capability} = confirmation;
    if (this.isOpen) throw new PageRequestRefused("conflict");
    const refusals = this.#refusals.get(capability) ?? 0;
    if (refusals >= maximumRefusals) throw new PageRequestRefused("declined");
    const accepted = await new Promise<boolean | null>((resolve) => {
      this.#close = () => resolve(null);
      this.#show({answer: resolve, confirmation});
    });
    this.#close = null;
    this.#show(null);
    // The preview closed, so the person gave no answer.
    if (accepted === null) throw new PageRequestRefused("unavailable");
    this.#refusals.set(capability, accepted ? 0 : refusals + 1);
    if (!accepted) throw new PageRequestRefused("declined");
  }

  /** Remove the confirmation of a page that closed. */
  withdraw(): void {
    this.#close?.();
  }
}
