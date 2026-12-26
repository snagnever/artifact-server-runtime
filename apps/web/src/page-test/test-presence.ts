import {declaredCapabilities} from "../../../../src/core/artifact-runtime.js";
import {
  maximumPageEventBytes,
  maximumPageEvents,
  maximumPresenceStateBytes,
  pageEventSeconds,
} from "../../../../src/core/page-presence.js";
import {PageRequestRefused} from "../page-runtime/connection.ts";
import type {
  DocumentValue,
  JsonValue,
  PresentPerson,
  ReceivedEvent,
} from "../page-runtime/protocol.ts";
import type {PresenceChange} from "../page-runtime/watches.ts";
import type {PresenceSource} from "../review/page-presence.ts";
import type {ChangeSignal} from "./change-signal.ts";
import type {TestSettings} from "./settings.ts";

type StoredEvent = PresenceChange["events"][number] & {readonly number: number};

/** The page of a person that the test simulates. */
const foreignPage = "test";

/** The people who have the page open, and their events. */
export class TestPresence implements PresenceSource {
  readonly #changed: ChangeSignal;
  #events: readonly StoredEvent[] = [];
  #lastEvent = 0;
  readonly #people = new Map<string, DocumentValue>();
  /** A new number for each change of the people. */
  #position = 1;
  #sentAt: readonly number[] = [];
  readonly #settings: TestSettings;

  constructor(settings: TestSettings, changed: ChangeSignal) {
    this.#changed = changed;
    this.#settings = settings;
  }

  async enter(state: DocumentValue | null): Promise<void> {
    this.requireTopic(null);
    if (state !== null && sizeOf(state) > maximumPresenceStateBytes) {
      throw new PageRequestRefused("invalid_request");
    }
    const {visitorId} = this.#settings.visitor;
    if (state === null && this.#people.has(visitorId)) return;
    this.#show(visitorId, state ?? {});
  }

  async send({page, topic, value}: Parameters<PresenceSource["send"]>[0]): Promise<void> {
    this.requireTopic(topic);
    if (sizeOf(value) > maximumPageEventBytes) throw new PageRequestRefused("invalid_request");
    const oldest = Date.now() - pageEventSeconds * 1_000;
    const recent = this.#sentAt.filter((time) => time > oldest);
    if (recent.length >= maximumPageEvents) throw new PageRequestRefused("rate_limited");
    this.#sentAt = [...recent, Date.now()];
    this.#addEvent({page, topic, value, visitorId: this.#settings.visitor.visitorId});
  }

  /** Refuse a page whose declaration does not name the presence or the topic. */
  requireTopic(topic: string | null): void {
    const {presence} = declaredCapabilities(this.#settings.declaration);
    if (presence === undefined || (topic !== null && !presence.topics.includes(topic))) {
      throw new PageRequestRefused("not_declared");
    }
  }

  /** Show another person, or remove this person with null. */
  presentAs(visitorId: string, state: DocumentValue | null): void {
    if (state !== null) {
      this.#show(visitorId, state);
      return;
    }
    if (!this.#people.delete(visitorId)) return;
    this.#position += 1;
    this.#changed.notify();
  }

  /** Send an event from the page of another person. */
  sendAs(visitorId: string, topic: string, value: JsonValue): void {
    this.#addEvent({page: foreignPage, topic, value, visitorId});
  }

  hasChangedAfter(cursor: string): boolean {
    return cursor !== this.#cursor;
  }

  /** Read the people and the events after a position. An empty one is the start. */
  read(cursor: string): PresenceChange {
    const [event, position] = cursor.split(".").map(Number);
    return {
      cursor: this.#cursor,
      events: cursor === "" || event === undefined
        ? []
        : this.#events.filter(({number}) => number > event)
          .map(({number: _number, ...sent}) => sent),
      people: position === this.#position ? null : this.#listPeople(),
    };
  }

  get #cursor(): string {
    return `${this.#lastEvent}.${this.#position}`;
  }

  #listPeople(): readonly PresentPerson[] {
    const {declaration, people, visitor} = this.#settings;
    const hasNames = declaredCapabilities(declaration).profile !== undefined;
    const names = new Map([visitor, ...people].map(({name, visitorId}) => [visitorId, name]));
    return [...this.#people]
      .toSorted(([left], [right]) => left < right ? -1 : 1)
      .map(([visitorId, state]) =>
        hasNames ? {name: names.get(visitorId) ?? visitorId, state, visitorId} : {state, visitorId}
      );
  }

  #show(visitorId: string, state: DocumentValue): void {
    this.#people.set(visitorId, state);
    this.#position += 1;
    this.#changed.notify();
  }

  #addEvent(event: ReceivedEvent & {readonly page: string}): void {
    this.#lastEvent += 1;
    this.#events = [...this.#events, {...event, number: this.#lastEvent}];
    this.#changed.notify();
  }
}

function sizeOf(value: JsonValue): number {
  return new TextEncoder().encode(JSON.stringify(value)).byteLength;
}
