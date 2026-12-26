import type {Schema} from "effect";

import type {DocumentValue} from "./artifact-data.js";

/** One person who has the page of an artifact open. */
export interface PresenceEntry {
  /** What the page of this person adds to the entry. */
  readonly state: DocumentValue;
  readonly visitorId: string;
}

/** One temporary message between the open pages of an artifact. */
export interface PageEvent {
  /** Names the page that sent the event, so that this page can ignore it. */
  readonly page: string;
  readonly topic: string;
  readonly value: Schema.Json;
  /** The person whose page sent the event. */
  readonly visitorId: string;
}

/** One stored event. A later event has a larger number. */
export interface StoredPageEvent extends PageEvent {
  readonly number: number;
}

/** How long an entry of presence stays after its last renewal. */
export const presenceSeconds = 30;

/** How long an event stays. The rate limit counts the events that stay. */
export const pageEventSeconds = 60;

/** The most events that one person can send in one artifact while they stay. */
export const maximumPageEvents = 60;

/** The largest state of one person, as UTF-8 JSON. */
export const maximumPresenceStateBytes = 1024;

/** The largest value of one event, as UTF-8 JSON. */
export const maximumPageEventBytes = 4 * 1024;
