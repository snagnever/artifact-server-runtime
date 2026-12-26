import {PageRequestRefused} from "@/page-runtime/connection";
import type {DocumentValue, JsonValue, PageEvent} from "@/page-runtime/protocol";
import type {PageWatches} from "@/page-runtime/watches";

/** The time between two renewals. The server keeps an entry for 30 seconds. */
const renewalMilliseconds = 10_000;

/** The shortest time between two changes that the page makes. */
const changeMilliseconds = 1_000;

/** How one page writes its presence and its events. */
export interface PresenceSource {
  /** Show the person. Null keeps the state that the server has. */
  readonly enter: (state: DocumentValue | null) => Promise<void>;
  readonly send: (event: {
    readonly page: string;
    readonly topic: string;
    readonly value: JsonValue;
  }) => Promise<void>;
}

const pause = (milliseconds: number): Promise<void> =>
  new Promise((resolve) => {
    window.setTimeout(resolve, milliseconds);
  });

/**
 * The presence of the person in one open page.
 *
 * The first use shows the person, and renewals keep the entry until the page
 * closes. A hidden browser tab does not renew, so the person then disappears.
 */
export class PagePresence {
  readonly #page = crypto.randomUUID();
  readonly #send: (event: PageEvent) => void;
  readonly #source: PresenceSource;
  readonly #watches: PageWatches;
  #closed = false;
  /** One change that waits. Later states replace its state. */
  #change: Promise<void> | null = null;
  #enteredAt = 0;
  #renewal: number | null = null;
  /** Null until the page sets a state, so that this tab keeps the one of another tab. */
  #state: DocumentValue | null = null;

  constructor(
    source: PresenceSource,
    watches: PageWatches,
    send: (event: PageEvent) => void,
  ) {
    this.#send = send;
    this.#source = source;
    this.#watches = watches;
    document.addEventListener("visibilitychange", this.#showAgain);
  }

  /** Show the person, and send the people and the events to the page. */
  async start(): Promise<void> {
    if (this.#renewal === null) await this.#enter(null);
    if (this.#closed || this.#watches.hasPresence()) return;
    this.#watches.startPresence({
      end: (code) => {
        this.#stopRenewal();
        this.#send({presence: {error: {code}}});
      },
      receive: ({events, people}) => {
        const others = events
          .filter(({page}) => page !== this.#page)
          .map(({topic, value, visitorId}) => ({topic, value, visitorId}));
        if (people !== null || others.length > 0) {
          this.#send({presence: {events: others, people}});
        }
      },
    });
  }

  /** Send no more people and events. The person stays visible. */
  stop(): void {
    this.#watches.stopPresence();
  }

  set(state: DocumentValue): Promise<void> {
    this.#state = state;
    this.#change ??= this.#changeSoon();
    return this.#change;
  }

  send(topic: string, value: JsonValue): Promise<void> {
    return this.#source.send({page: this.#page, topic, value});
  }

  close(): void {
    this.#closed = true;
    this.#stopRenewal();
    document.removeEventListener("visibilitychange", this.#showAgain);
  }

  async #changeSoon(): Promise<void> {
    await pause(Math.max(0, this.#enteredAt + changeMilliseconds - Date.now()));
    this.#change = null;
    await this.#enter(this.#state);
  }

  async #enter(state: DocumentValue | null): Promise<void> {
    this.#enteredAt = Date.now();
    await this.#source.enter(state);
    this.#renewLater();
  }

  #renewLater(): void {
    this.#stopRenewal();
    if (this.#closed) return;
    this.#renewal = window.setTimeout(() => void this.#renew(null), renewalMilliseconds);
  }

  async #renew(state: DocumentValue | null): Promise<void> {
    // The event of the visible tab renews the entry again.
    if (document.hidden) return;
    try {
      await this.#enter(state);
    } catch (cause) {
      // The reader of the presence tells the page why the access ended.
      const canPass = !(cause instanceof PageRequestRefused) ||
        cause.code === "failed" || cause.code === "rate_limited";
      if (canPass) this.#renewLater();
      else this.#stopRenewal();
    }
  }

  readonly #showAgain = (): void => {
    // The entry can be gone, so this renewal has the state.
    if (!document.hidden && this.#renewal !== null) void this.#renew(this.#state);
  };

  #stopRenewal(): void {
    if (this.#renewal !== null) window.clearTimeout(this.#renewal);
    this.#renewal = null;
  }
}
