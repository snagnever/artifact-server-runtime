import {afterEach, beforeEach, describe, expect, test} from "vitest";

import type {OpenPageQuestion, PageQuestionLimits} from "../../src/core/page-questions.js";
import {ArtifactDataFixture, browserPerson} from "./artifact-data.js";
import type {DocumentStorage, DocumentStorageConnection} from "./document-storage.js";

const owner = browserPerson("question-owner");
const at = (minute: number) => `2026-12-26T12:0${minute}:00.000Z`;
const limits: PageQuestionLimits = {maximumOpen: 2, maximumRecent: 3, recentSince: at(0)};

/** Define the storage behavior of questions from a page for one database. */
export function definePageQuestionContract({name, openStorage}: {
  readonly name: string;
  readonly openStorage: () => Promise<DocumentStorage>;
}): void {
  describe(`questions of a page on ${name}`, {timeout: 60_000}, () => {
    let fixture: ArtifactDataFixture;
    let connection: DocumentStorageConnection;

    beforeEach(async () => {
      fixture = await ArtifactDataFixture.start(owner, {}, openStorage);
      await fixture.declare(owner, {capabilities: {questions: {}}, version: 2});
      connection = await fixture.storage.connect();
    }, 60_000);

    afterEach(async () => {
      await connection.close();
      await fixture.close();
    });

    const open = (id: string, minute: number, changes: Partial<OpenPageQuestion> = {}) =>
      connection.repository.pageQuestions.open({
        artifactId: fixture.artifact.id,
        createdAt: at(minute),
        expiresAt: at(9),
        id,
        principalId: owner.id,
        ...changes,
      }, limits);
    const listIds = async (principalId: string, now = at(4)) =>
      (await connection.repository.pageQuestions.list(
        {artifactId: fixture.artifact.id, principalId},
        now,
      )).map(({id, state}) => [id, state]);

    test("RTM-022: the storage counts the open and the recent questions of each person, and a question ends one time", async () => {
      const {pageQuestions} = connection.repository;
      expect(await open("dsp_one", 1)).toBe(true);
      expect(await open("dsp_two", 2)).toBe(true);
      expect(await open("dsp_three", 3)).toBe(false);
      expect(await open("dsp_other", 3, {principalId: "other"})).toBe(true);
      const answered = {answerText: "Yes é 🙂", expiresAt: at(8), id: "dsp_one"} as const;
      expect(await pageQuestions.end({...answered, state: "answered"})).toBe(true);
      expect(await pageQuestions.end({...answered, answerText: null, state: "canceled"}))
        .toBe(false);
      expect(await open("dsp_three", 3)).toBe(true);
      await pageQuestions.end({answerText: null, expiresAt: at(8), id: "dsp_two", state: "failed"});
      // Three questions in the hour are the maximum, also after two of them ended.
      expect(await open("dsp_four", 4)).toBe(false);
      expect(await listIds(owner.id)).toEqual([
        ["dsp_one", "answered"],
        ["dsp_two", "failed"],
        ["dsp_three", null],
      ]);
      expect((await pageQuestions.list(
        {artifactId: fixture.artifact.id, principalId: owner.id},
        at(4),
      ))[0]).toEqual({
        agentLastSeenAt: null,
        answerText: "Yes é 🙂",
        contentJson: null,
        createdAt: at(1),
        dispatchState: null,
        id: "dsp_one",
        state: "answered",
      });
      expect(await listIds("other")).toEqual([["dsp_other", null]]);
    });

    test("RTM-022: two servers that store questions at the same time do not exceed the limit", async () => {
      const second = await fixture.storage.connect();
      try {
        const stored = await Promise.all(
          Array.from({length: 8}, (_, index) =>
            (index % 2 === 0 ? connection : second).repository.pageQuestions.open({
              artifactId: fixture.artifact.id,
              createdAt: at(1),
              expiresAt: at(9),
              id: `dsp_${index}`,
              principalId: owner.id,
            }, limits)),
        );
        expect(stored.filter(Boolean)).toHaveLength(2);
        expect(await listIds(owner.id)).toHaveLength(2);
      } finally {
        await second.close();
      }
    });

    test("RTM-022: an expired question, a discarded question, and the questions of a deleted artifact leave no row", async () => {
      const {pageQuestions} = connection.repository;
      await open("dsp_one", 1, {expiresAt: at(5)});
      await open("dsp_two", 1);
      expect(await listIds(owner.id, at(5))).toEqual([["dsp_two", null]]);
      await pageQuestions.deleteExpired(at(5));
      expect(await fixture.rows("SELECT id FROM artifact_page_questions"))
        .toEqual([{id: "dsp_two"}]);
      await pageQuestions.discard("dsp_two");
      expect(await listIds(owner.id)).toEqual([]);
      await open("dsp_three", 2);
      await fixture.deleteArtifact(owner);
      expect(await fixture.rows("SELECT id FROM artifact_page_questions")).toEqual([]);
    });
  });
}
