import {type PageRequest, PageRequestRefused} from "./connection.ts";
import {
  maximumWatches,
  type PageErrorCode,
  type PageResult,
  type PageWatchEvent,
  type PresentPerson,
  type ReceivedEvent,
} from "./protocol.ts";

/*
 * The watches of one page. One reader asks which collections changed, and each
 * watch of a changed collection then runs its query again. The changes contain
 * no document, so the server checks the access for each query. The same reader
 * also carries the presence, so that a page needs one open request at most.
 */

/** The collections that changed after a revision. Null means all of them. */
export interface PageChanges {
  readonly collections: readonly {
    readonly collection: string;
    readonly scope: "personal" | "shared";
  }[] | null;
  /** Present if the read selected the presence. */
  readonly presence?: PresenceChange | undefined;
  readonly revision: number;
}

/** The people and the events after a position. */
export interface PresenceChange {
  readonly cursor: string;
  readonly events: readonly (ReceivedEvent & {readonly page: string})[];
  /** Null if the people did not change. */
  readonly people: readonly PresentPerson[] | null;
}

/** Receives the presence until it ends. */
export interface PresenceReceiver {
  readonly end: (code: PageErrorCode) => void;
  readonly receive: (change: PresenceChange) => void;
}

/** The request that starts one watch. */
export type WatchRequest = Extract<PageRequest, {operation: "watch"}>;

/** How the watches of one page read from the server. */
export interface WatchSource {
  /** The time between two reads of the changes. */
  readonly pauseMilliseconds: number;
  readonly query: (request: WatchRequest) => Promise<PageResult>;
  /**
   * Read the changes after a revision. Null reads only the current revision.
   * With a position, also read the presence. An empty one starts the presence.
   */
  readonly readChanges: (
    after: number | null,
    presence: string | null,
    signal: AbortSignal,
  ) => Promise<PageChanges>;
}

interface OpenWatch {
  /** Resolves when the page can receive the first result, or never will. */
  readonly first: Promise<unknown>;
  readonly request: WatchRequest;
}

interface ChangeReader {
  readonly current: Promise<PageChanges>;
  readonly stop: AbortController;
}

interface OpenPresence {
  cursor: string;
  readonly receiver: PresenceReceiver;
}

const firstRetryMilliseconds = 1_000;
const longestRetryMilliseconds = 60_000;

/** Runs the watches of one page until its connection closes. */
export class PageWatches {
  readonly #open = new Map<number, OpenWatch>();
  /** Ends the open request, so that the next one has the current selection. */
  #interruption = new AbortController();
  #presence: OpenPresence | null = null;
  #reader: ChangeReader | null = null;
  readonly #send: (event: PageWatchEvent) => void;
  readonly #source: WatchSource;

  constructor(source: WatchSource, send: (event: PageWatchEvent) => void) {
    this.#send = send;
    this.#source = source;
  }

  /** Start one watch and return its first result. */
  async start(request: WatchRequest): Promise<PageResult> {
    if (this.#open.has(request.watch)) throw new PageRequestRefused("invalid_request");
    if (this.#open.size >= maximumWatches) throw new PageRequestRefused("limit_reached");
    // The reader knows its first revision before the query, so no change
    // between the two can be lost.
    const {current} = this.#reader ?? this.#startReader();
    const first = current.then(() => this.#source.query(request));
    this.#open.set(request.watch, {first: first.catch(() => null), request});
    try {
      return await first;
    } catch (cause) {
      this.stop(request.watch);
      throw cause;
    }
  }

  /** End one watch. The reader stops with the last one. */
  stop(watch: number): void {
    this.#open.delete(watch);
    this.#closeWithoutUse();
  }

  /** Read the presence too. A second call starts again with the new receiver. */
  startPresence(receiver: PresenceReceiver): void {
    this.#presence = {cursor: "", receiver};
    if (this.#reader === null) this.#startReader();
    else this.#interruption.abort();
  }

  hasPresence(): boolean {
    return this.#presence !== null;
  }

  stopPresence(): void {
    this.#presence = null;
    this.#closeWithoutUse();
  }

  #closeWithoutUse(): void {
    if (this.#open.size === 0 && this.#presence === null) this.close();
  }

  close(): void {
    this.#open.clear();
    this.#presence = null;
    this.#reader?.stop.abort();
    this.#reader = null;
  }

  #startReader(): ChangeReader {
    const stop = new AbortController();
    const presence = this.#presence;
    const current = this.#source.readChanges(null, presence?.cursor ?? null, stop.signal);
    const reader = {current, stop};
    this.#reader = reader;
    void current.then(
      (changes) => {
        this.#deliverPresence(presence, changes);
        this.#readLater(reader, changes.revision, 0);
        return null;
      },
      // Each watch that waits for the revision reports this failure.
      (cause: unknown) => {
        if (reader === this.#reader) this.#endPresence(endingCode(cause) ?? "failed");
        return null;
      },
    );
    return reader;
  }

  #deliverPresence(presence: OpenPresence | null, changes: PageChanges): void {
    if (presence === null || presence !== this.#presence) return;
    if (changes.presence === undefined) return;
    presence.cursor = changes.presence.cursor;
    presence.receiver.receive(changes.presence);
  }

  #endPresence(code: PageErrorCode): void {
    const presence = this.#presence;
    this.stopPresence();
    presence?.receiver.end(code);
  }

  #readLater(reader: ChangeReader, revision: number, failures: number): void {
    const pause = failures === 0
      ? this.#source.pauseMilliseconds
      : Math.min(firstRetryMilliseconds * 2 ** (failures - 1), longestRetryMilliseconds);
    window.setTimeout(() => void this.#read(reader, revision, failures), pause);
  }

  async #read(reader: ChangeReader, revision: number, failures: number): Promise<void> {
    if (reader !== this.#reader) return;
    if (document.hidden) {
      document.addEventListener(
        "visibilitychange",
        () => void this.#read(reader, revision, 0),
        {once: true},
      );
      return;
    }
    const interruption = new AbortController();
    this.#interruption = interruption;
    const presence = this.#presence;
    const hide = (): void => interruption.abort();
    document.addEventListener("visibilitychange", hide, {once: true});
    try {
      const changes = await this.#source.readChanges(
        revision,
        presence?.cursor ?? null,
        AbortSignal.any([interruption.signal, reader.stop.signal]),
      );
      this.#deliverPresence(presence, changes);
      // A failed query keeps the revision, so the next read repeats the change.
      await this.#repeatQueries(changes);
      this.#readLater(reader, changes.revision, 0);
    } catch (cause) {
      if (interruption.signal.aborted) return this.#read(reader, revision, 0);
      const code = endingCode(cause);
      if (code === null) this.#readLater(reader, revision, failures + 1);
      else if (reader === this.#reader) this.#endAll(code);
    } finally {
      document.removeEventListener("visibilitychange", hide);
    }
  }

  async #repeatQueries({collections}: PageChanges): Promise<void> {
    const changed = [...this.#open].filter(([, {request}]) =>
      collections === null || collections.some(({collection, scope}) =>
        collection === request.collection && scope === request.scope
      )
    );
    await Promise.all(changed.map(([watch, open]) => this.#repeatQuery(watch, open)));
  }

  async #repeatQuery(watch: number, open: OpenWatch): Promise<void> {
    await open.first;
    if (this.#open.get(watch) !== open) return;
    try {
      const value = await this.#source.query(open.request);
      if (this.#open.get(watch) === open) this.#send({value, watch});
    } catch (cause) {
      const code = endingCode(cause);
      if (code === null) throw cause;
      this.#send({error: {code}, watch});
      this.stop(watch);
    }
  }

  #endAll(code: PageErrorCode): void {
    for (const watch of this.#open.keys()) this.#send({error: {code}, watch});
    this.#open.clear();
    this.#endPresence(code);
  }
}

/**
 * The reason that ends a watch, or null for a failure that can pass. A lost
 * session can pass, because the person can sign in again.
 */
function endingCode(cause: unknown): PageErrorCode | null {
  if (!(cause instanceof PageRequestRefused)) return null;
  return cause.code === "failed" || cause.code === "rate_limited" ? null : cause.code;
}
