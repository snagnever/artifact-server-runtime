import {describe, expect, test} from "vitest";
import {z} from "zod";

import {ArtifactDataFixture, browserPerson, serviceKey, TestClock} from "./artifact-data.js";
import type {DocumentStorage} from "./document-storage.js";
import {principalCapabilities} from "../../src/core/identity.js";

const contractTimeoutMilliseconds = 60_000;
const ada = browserPerson("presence-ada");
const ben = browserPerson("presence-ben");
const declaration = {capabilities: {presence: {topics: ["wave"]}}, version: 2};

const presenceSchema = z.object({
  cursor: z.string(),
  events: z.array(z.object({
    page: z.string(),
    topic: z.string(),
    value: z.unknown(),
    visitorId: z.string(),
  }).strict()),
  people: z.array(z.object({state: z.unknown(), visitorId: z.string()}).strict()).nullable(),
}).strict();

/** Define the rules for presence and events that every database must follow. */
export function definePagePresenceContract({name, openStorage}: {
  readonly name: string;
  readonly openStorage: () => Promise<DocumentStorage>;
}): void {
  describe(`presence and events on ${name}`, () => {
    /** Give two servers one clock, so that only the test lets time pass. */
    const withServers = async (
      check: (
        first: ArtifactDataFixture,
        second: ArtifactDataFixture,
        clock: TestClock,
      ) => Promise<void>,
    ): Promise<void> => {
      const clock = new TestClock("2126-01-01T00:00:00.000Z");
      const first = await ArtifactDataFixture.start(ada, {}, openStorage, clock);
      try {
        await first.declare(ada, declaration);
        await check(first, await first.replica({}, clock), clock);
      } finally {
        await first.close();
      }
    };

    test("RTM-020: two servers show the same people and give each event one time after a position", async () => {
      await withServers(async (first, second) => {
        await first.enter(ada, {tool: "pen"});
        await second.enter(ben);
        const start = presenceSchema.parse(await first.presence(ada));
        expect(start.events).toEqual([]);
        expect(start.people?.map(({state}) => state)).toHaveLength(2);
        expect(start.people?.map(({state}) => state)).toEqual(
          expect.arrayContaining([{tool: "pen"}, {}]),
        );
        expect(await first.presence(ada, start.cursor))
          .toEqual({cursor: start.cursor, events: [], people: null});

        await second.sendEvent(ben, "wave", {n: 1});
        await second.sendEvent(ben, "wave", [2]);
        const next = presenceSchema.parse(await first.presence(ada, start.cursor));
        expect(next.people).toBeNull();
        expect(next.events.map(({page, value}) => [page, value]))
          .toEqual([[ben.id, {n: 1}], [ben.id, [2]]]);
        expect(presenceSchema.parse(await first.presence(ada, next.cursor)).events).toEqual([]);

        await second.enter(ben, {tool: "eraser"});
        const changed = presenceSchema.parse(await first.presence(ada, next.cursor));
        expect(changed.people).toHaveLength(2);
        expect(changed.people).toContainEqual({
          state: {tool: "eraser"},
          visitorId: next.events[0]?.visitorId,
        });
        // A renewal without a state keeps the state that another tab set.
        await first.enter(ben, null);
        expect(await first.presence(ada, changed.cursor))
          .toMatchObject({events: [], people: null});
      });
    }, contractTimeoutMilliseconds);

    test("RTM-020: expired rows leave the database, and the number of an event does not return", async () => {
      await withServers(async (first, second, clock) => {
        await first.enter(ada);
        await second.enter(ben);
        const start = presenceSchema.parse(await first.presence(ada));
        await second.sendEvent(ben, "wave", 1);
        const next = presenceSchema.parse(await first.presence(ada, start.cursor));
        expect(await rows(first)).toEqual([2, 1]);

        clock.set("2126-01-01T00:00:29.000Z");
        await first.enter(ada);
        clock.set("2126-01-01T00:00:30.000Z");
        expect(presenceSchema.parse(await first.presence(ada, next.cursor)).people)
          .toHaveLength(1);
        expect(await rows(first)).toEqual([1, 1]);
        clock.set("2126-01-01T00:01:00.000Z");
        const late = presenceSchema.parse(await first.presence(ada, start.cursor));
        expect(late).toMatchObject({events: [], people: []});
        expect(await rows(first)).toEqual([0, 0]);

        await second.sendEvent(ben, "wave", 2);
        expect(presenceSchema.parse(await first.presence(ada, next.cursor)).events)
          .toMatchObject([{value: 2}]);
      });
    }, contractTimeoutMilliseconds);

    test("RTM-020: servers together accept 60 events of one person in 60 seconds, and refuse other topics, large values, and callers without a page", async () => {
      await withServers(async (first, second, clock) => {
        const results = await Promise.all(Array.from({length: 64}, (_, index) =>
          (index % 2 === 0 ? first : second).sendEvent(ada, "wave", index)
        ));
        expect(results.filter((result) => result === "DataRateLimited")).toHaveLength(4);
        expect(await rows(first)).toEqual([0, 60]);
        expect(await second.sendEvent(ben, "wave", 0)).toBeUndefined();
        clock.set("2126-01-01T00:01:00.000Z");
        expect(await first.sendEvent(ada, "wave", 0)).toBeUndefined();

        expect(await first.sendEvent(ada, "other", 0)).toBe("RuntimeNotDeclared");
        expect(await first.sendEvent(ada, "wave", "x".repeat(4 * 1024 - 1)))
          .toBe("InvalidCapabilityRequest");
        expect(await first.enter(ada, [])).toBe("InvalidCapabilityRequest");
        expect(await first.enter(ada, {text: "x".repeat(1024)}))
          .toBe("InvalidCapabilityRequest");
        expect(await first.presence(ada, "1.x")).toBe("InvalidCapabilityRequest");
        const agent = serviceKey("presence-agent", [
          principalCapabilities.readArtifacts,
          principalCapabilities.manageAnyArtifact,
        ]);
        expect(await first.enter(agent)).toBe("AuthorizationDenied");
        expect(await first.presence(agent)).toBe("AuthorizationDenied");
      });
    }, contractTimeoutMilliseconds);

    test("RTM-020: the deletion of the artifact deletes its presence and events", async () => {
      await withServers(async (first, second) => {
        await first.enter(ada);
        await second.sendEvent(ben, "wave", 1);
        await first.deleteArtifact(ada);
        expect(await rows(first)).toEqual([0, 0]);
      });
    }, contractTimeoutMilliseconds);
  });
}

/** Count the stored people and events. */
async function rows(fixture: ArtifactDataFixture): Promise<readonly number[]> {
  const [people, events] = await Promise.all([
    fixture.rows("SELECT principal_id FROM artifact_presence"),
    fixture.rows("SELECT topic FROM artifact_page_events"),
  ]);
  return [people.length, events.length];
};
