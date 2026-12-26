import {createHash} from "node:crypto";

import {Context, DateTime, Effect, Layer, type Schema} from "effect";

import type {ApplicationClock} from "./application-clock.js";
import {
  ArtifactCapabilityService,
  type CapabilityCommand,
  type CapabilityFailure,
} from "./artifact-capability.js";
import {
  type ArtifactPeopleFailure,
  ArtifactPeopleService,
  maximumPeopleIds,
} from "./artifact-people.js";
import {isJsonObject} from "./document-input.js";
import {
  type ArtifactRepositoryFailure,
  AuthorizationDenied,
  DataRateLimited,
  InvalidCapabilityRequest,
  RuntimeNotDeclared,
} from "../core/errors.js";
import {isInteractiveSessionPrincipal} from "../core/identity.js";
import {
  maximumPageEventBytes,
  maximumPageEvents,
  maximumPresenceStateBytes,
  type PageEvent,
  pageEventSeconds,
  type PresenceEntry,
  presenceSeconds,
  type StoredPageEvent,
} from "../core/page-presence.js";
import type {RenewPresence, SendPageEvent} from "../core/ports.js";

/** The most events that one answer returns. The next answer has the others. */
const maximumEventsPerAnswer = 100;

/** One person with the name, if the declaration also names `profile`. */
export interface PresentPerson extends PresenceEntry {
  readonly name?: string;
}

/** The presence and the events after one position. */
export interface PagePresence {
  /** The position for the next read. */
  readonly cursor: string;
  readonly events: readonly PageEvent[];
  /** Null if the people did not change after the position. */
  readonly people: readonly PresentPerson[] | null;
}

/** Selects what changed after a position. An empty one starts at the last event. */
export interface ReadPresenceCommand extends CapabilityCommand {
  readonly cursor: string;
}

/** The new state of the person in the browser session. */
export interface EnterPageCommand extends CapabilityCommand {
  /** Null keeps the state. */
  readonly state: Schema.Json;
}

/** One event for the other open pages of the artifact. */
export interface SendPageEventCommand extends CapabilityCommand {
  readonly page: string;
  readonly topic: string;
  readonly value: Schema.Json;
}

/** Persistence and time that presence needs. */
export interface PagePresenceDependencies {
  readonly clock: ApplicationClock;
  readonly repository: {
    readonly deleteExpired: (
      now: string,
    ) => Effect.Effect<void, ArtifactRepositoryFailure>;
    readonly findLastEvent: (
      artifactId: string,
    ) => Effect.Effect<number | null, ArtifactRepositoryFailure>;
    readonly listEvents: (
      artifactId: string,
      after: number,
      now: string,
      limit: number,
    ) => Effect.Effect<readonly StoredPageEvent[], ArtifactRepositoryFailure>;
    readonly listPresence: (
      artifactId: string,
      now: string,
      limit: number,
    ) => Effect.Effect<readonly PresenceEntry[], ArtifactRepositoryFailure>;
    readonly renewPresence: (
      command: RenewPresence,
    ) => Effect.Effect<void, ArtifactRepositoryFailure>;
    readonly sendEvent: (
      command: SendPageEvent,
    ) => Effect.Effect<boolean, ArtifactRepositoryFailure>;
  };
}

/** Expected failures of presence and events. */
export type PagePresenceFailure =
  | ArtifactPeopleFailure
  | CapabilityFailure
  | DataRateLimited
  | InvalidCapabilityRequest;

interface PagePresenceOperations {
  /** Show the person in the browser session, and renew the entry. */
  readonly enter: (command: EnterPageCommand) => Effect.Effect<void, PagePresenceFailure>;
  /**
   * Report whether something changed after a position. This read has no access
   * check. Use it only in the server, and call `read` before an answer.
   */
  readonly hasChanged: (
    artifactId: string,
    cursor: string,
  ) => Effect.Effect<boolean, ArtifactRepositoryFailure>;
  readonly read: (
    command: ReadPresenceCommand,
  ) => Effect.Effect<PagePresence, PagePresenceFailure>;
  readonly send: (command: SendPageEventCommand) => Effect.Effect<void, PagePresenceFailure>;
}

/** Shows who has a page open, and carries temporary events between pages. */
export class PagePresenceService extends Context.Service<
  PagePresenceService,
  PagePresenceOperations
>()("artifact-server/application/PagePresenceService") {
  static readonly layer = (
    {clock, repository}: PagePresenceDependencies,
  ): Layer.Layer<
    PagePresenceService,
    never,
    ArtifactCapabilityService | ArtifactPeopleService
  > =>
    Layer.effect(
      PagePresenceService,
      Effect.gen(function*() {
        const {requireCapability} = yield* ArtifactCapabilityService;
        const people = yield* ArtifactPeopleService;

        /** Admit only a person, because an agent has no open page. */
        const requirePerson = Effect.fnUntraced(function*(command: CapabilityCommand) {
          const {artifact, settings, visitorId} = yield* requireCapability(
            command,
            "presence",
          );
          if (visitorId === null || !isInteractiveSessionPrincipal(command.principal)) {
            return yield* new AuthorizationDenied({
              message: "Only a person in a browser session has presence.",
            });
          }
          return {artifact, settings, visitorId};
        });

        const readState = Effect.fnUntraced(function*(artifactId: string, now: string) {
          const [entries, lastEvent] = yield* Effect.all([
            repository.listPresence(artifactId, now, maximumPeopleIds),
            repository.findLastEvent(artifactId),
          ], {concurrency: "unbounded"});
          return {
            digest: createHash("sha256").update(JSON.stringify(entries)).digest("hex"),
            entries,
            lastEvent,
          };
        });

        /** Without `profile`, the page gets no name. */
        const withNames = Effect.fnUntraced(function*(
          command: CapabilityCommand,
          entries: readonly PresenceEntry[],
        ) {
          const visitorIds = entries.map(({visitorId}) => visitorId);
          const named = yield* people.get({...command, visitorIds}).pipe(
            Effect.catchTag("RuntimeNotDeclared", () => Effect.succeed(null)),
          );
          if (named === null) return entries;
          const names = new Map(named.map(({name, visitorId}) => [visitorId, name]));
          // A person without a name lost the access or withdrew the consent.
          return entries.flatMap((entry): PresentPerson[] => {
            const name = names.get(entry.visitorId);
            return name === undefined ? [] : [{...entry, name}];
          });
        });

        const enter = Effect.fn("PagePresenceService.enter")(
          function*(command: EnterPageCommand) {
            const {state} = command;
            const {artifact, visitorId} = yield* requirePerson(command);
            if (
              state !== null &&
              (!isJsonObject(state) || byteLength(state) > maximumPresenceStateBytes)
            ) {
              return yield* new InvalidCapabilityRequest({
                message:
                  `The state of a person must be a JSON object of at most ${maximumPresenceStateBytes} bytes.`,
              });
            }
            const now = yield* clock.now;
            yield* repository.deleteExpired(DateTime.formatIso(now));
            return yield* repository.renewPresence({
              artifactId: artifact.id,
              expiresAt: DateTime.formatIso(DateTime.add(now, {seconds: presenceSeconds})),
              principalId: command.principal.id,
              state,
              visitorId,
            });
          },
        );

        const hasChanged = Effect.fn("PagePresenceService.hasChanged")(
          function*(artifactId: string, cursor: string) {
            const now = DateTime.formatIso(yield* clock.now);
            const position = parseCursor(cursor);
            const {digest, lastEvent} = yield* readState(artifactId, now);
            return position === null || digest !== position.digest ||
              (lastEvent !== null && lastEvent > position.event);
          },
        );

        const read = Effect.fn("PagePresenceService.read")(
          function*(command: ReadPresenceCommand) {
            const {artifact} = yield* requirePerson(command);
            const position = parseCursor(command.cursor);
            if (position === null && command.cursor !== "") {
              return yield* new InvalidCapabilityRequest({
                message: "The position of the presence is not valid.",
              });
            }
            const now = DateTime.formatIso(yield* clock.now);
            yield* repository.deleteExpired(now);
            const {digest, entries, lastEvent} = yield* readState(artifact.id, now);
            const events = position === null ? [] : yield* repository.listEvents(
              artifact.id,
              position.event,
              now,
              maximumEventsPerAnswer,
            );
            const start = position?.event ?? lastEvent ?? 0;
            const presence: PagePresence = {
              cursor: `${events.at(-1)?.number ?? start}.${digest}`,
              events: events.map(({page, topic, value, visitorId}) =>
                ({page, topic, value, visitorId})),
              people: digest === position?.digest
                ? null
                : yield* withNames(command, entries),
            };
            return presence;
          },
        );

        const send = Effect.fn("PagePresenceService.send")(
          function*(command: SendPageEventCommand) {
            const {artifact, settings, visitorId} = yield* requirePerson(command);
            const {page, topic, value} = command;
            if (!settings.topics.includes(topic)) {
              yield* new RuntimeNotDeclared({
                message: "The runtime declaration of the artifact does not name this topic.",
              });
            }
            if (byteLength(value) > maximumPageEventBytes) {
              yield* new InvalidCapabilityRequest({
                message:
                  `The value of an event can have at most ${maximumPageEventBytes} bytes.`,
              });
            }
            const now = yield* clock.now;
            const sentAt = DateTime.formatIso(now);
            yield* repository.deleteExpired(sentAt);
            const stored = yield* repository.sendEvent({
              artifactId: artifact.id,
              expiresAt: DateTime.formatIso(DateTime.add(now, {seconds: pageEventSeconds})),
              maximumEvents: maximumPageEvents,
              page,
              principalId: command.principal.id,
              sentAt,
              topic,
              value,
              visitorId,
            });
            if (!stored) {
              yield* new DataRateLimited({
                message:
                  `One person can send ${maximumPageEvents} events in ${pageEventSeconds} seconds in an artifact.`,
                retryAfterSeconds: pageEventSeconds,
              });
            }
          },
        );

        return PagePresenceService.of({enter, hasChanged, read, send});
      }),
    );
}

function byteLength(value: Schema.Json): number {
  return Buffer.byteLength(JSON.stringify(value), "utf8");
}

function parseCursor(
  cursor: string,
): {readonly digest: string; readonly event: number} | null {
  const [, event, digest] = /^(\d{1,15})\.([0-9a-f]{64})$/u.exec(cursor) ?? [];
  return event === undefined || digest === undefined
    ? null
    : {digest, event: Number(event)};
}
