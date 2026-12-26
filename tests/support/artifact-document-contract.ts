import type {Schema} from "effect";
import {afterAll, beforeAll, describe, expect, test} from "vitest";
import {z} from "zod";

import type {BatchWrite} from "../../src/application/document-batch.js";
import type {DocumentQuery} from "../../src/application/document-query.js";
import type {Clock, PutArtifactDocument} from "../../src/core/ports.js";
import {ArtifactDataFixture, browserPerson, TestClock} from "./artifact-data.js";
import type {DocumentStorage} from "./document-storage.js";

const contractTimeoutMilliseconds = 60_000;

const declaration = {
  data: {
    collections: {
      board: {read: "member", write: "member"},
      votes: {read: "member", write: "author"},
    },
    personal: true,
  },
  version: 1,
};
const ada = browserPerson("contract-ada");
const ben = browserPerson("contract-ben");
const personal = {scope: "personal"} as const;
const emptyPage = {documents: [], nextAfter: null};

/** A value whose stored JSON has exactly this many bytes. */
const valueOfSize = (bytes: number) => ({t: "x".repeat(bytes - 8)});

/** One write of a batch that creates a document. */
const createDocument = (documentId: string, value: Schema.Json) => ({
  collection: "board",
  documentId,
  expectedRevision: 0,
  op: "set",
  scope: "shared",
  value,
} as const);

const note = (server: ArtifactDataFixture, id: string, person = ada) =>
  server.set(person, "board", id, {});

const idsFrom = (prefix: string, count: number) =>
  Array.from({length: count}, (_, index) => `${prefix}${index}`);

const sharedCollection = (collection: string) => ({collection, scope: "shared"});

const usageSchema = z.object({
  documentBytes: z.number(),
  documentCount: z.number(),
}).loose();

const writtenSchema = z.object({
  collection: z.string(),
  id: z.string(),
  replayed: z.boolean(),
  revision: z.number(),
  updatedAt: z.string(),
}).strict();

const changesSchema = z.object({
  collections: z.array(z.object({collection: z.string(), scope: z.string()}))
    .nullable(),
  revision: z.number(),
}).strict();

const batchResultSchema = z.object({
  appliedAt: z.string(),
  replayed: z.boolean(),
  results: z.array(z.object({
    collection: z.string(),
    existed: z.boolean(),
    id: z.string(),
    op: z.string(),
    revision: z.number().nullable(),
    scope: z.string(),
  }).strict()),
}).strict();

const queryPageSchema = z.object({
  documents: z.array(z.object({id: z.string()}).loose()),
  nextCursor: z.string().nullable(),
}).strict();

/** Values of each JSON type in one field, and texts that databases sort differently. */
const queryValues = {
  absent: {other: 1},
  array: {field: ["red", 7, null], nested: {deep: 2}},
  emoji: {field: "\u{1F600}"},
  empty: {field: ""},
  false: {field: false},
  lower: {field: "a"},
  minus: {field: -1.5},
  nul: {field: "a\u0000b"},
  null: {field: null},
  object: {field: {"0": "zero"}, nested: {deep: 10}},
  private: {field: "\uFFFD"},
  seven: {field: 7, nested: {deep: 1}},
  text7: {field: "7"},
  true: {field: true},
  upper: {field: "B"},
} as const;

const inFieldOrder =
  "null false true minus seven empty text7 upper lower nul private emoji";
const withoutOrder = "absent array object";
const field = ["field"];

/** Each query with the IDs that every database must return. */
const queryCases = [
  {expected: Object.keys(queryValues).join(" ")},
  {expected: `${inFieldOrder} ${withoutOrder}`, orderBy: {direction: "asc", field}},
  {
    expected: `${inFieldOrder.split(" ").toReversed().join(" ")} ${withoutOrder}`,
    orderBy: {direction: "desc", field},
  },
  {expected: "seven", where: [{field, op: "eq", value: 7}]},
  {expected: "text7", where: [{field, op: "eq", value: "7"}]},
  {expected: "null", where: [{field, op: "eq", value: null}]},
  {expected: "nul", where: [{field, op: "eq", value: "a\u0000b"}]},
  {expected: "minus", where: [{field, op: "ne", value: 7}]},
  {expected: "true", where: [{field, op: "ne", value: false}]},
  {expected: "minus", where: [{field, op: "lt", value: 7}]},
  {expected: "minus seven", where: [{field, op: "lte", value: 7}]},
  {expected: "emoji private", where: [{field, op: "gt", value: "b"}]},
  {expected: "lower nul", where: [
    {field, op: "gte", value: "a"},
    {field, op: "lt", value: "b"},
  ]},
  {expected: "null seven true", where: [
    {field, op: "in", value: [7, true, null, "none"]},
  ]},
  {expected: "array", where: [{field, op: "contains", value: "red"}]},
  {expected: "array", where: [{field, op: "contains", value: null}]},
  {expected: "", where: [{field, op: "contains", value: "7"}]},
  {expected: "absent", where: [{field, op: "exists", value: false}]},
  {expected: "", where: [{field: ["field", "1"], op: "exists", value: true}]},
  {expected: "object", where: [{field: ["field", "0"], op: "eq", value: "zero"}]},
  {expected: "", where: [{field: ["constructor"], op: "exists", value: true}]},
  {expected: "seven array object absent emoji empty", orderBy: {
    direction: "asc",
    field: ["nested", "deep"],
  }, where: [{field: ["$id"], op: "in", value: [
    "absent",
    "array",
    "emoji",
    "empty",
    "object",
    "seven",
  ]}]},
  {expected: "upper true text7", orderBy: {direction: "desc", field: ["$id"]}, where: [
    {field: ["$id"], op: "gt", value: "seven"},
  ]},
] satisfies readonly (Partial<DocumentQuery> & {readonly expected: string})[];

/** One database product that must store documents with the same results. */
export interface ArtifactDocumentContract {
  readonly name: string;
  readonly openStorage: () => Promise<DocumentStorage>;
}

/**
 * Register the behavior that every database must give to the document service.
 *
 * The rules that do not depend on a database have their own tests, which use
 * SQLite: `tests/conformance/artifact-runtime-documents.test.ts`.
 */
export function defineArtifactDocumentContract(
  {name, openStorage}: ArtifactDocumentContract,
): void {
  describe.sequential(`RTM-003 document contract on ${name}`, () => {
    const fixtures: ArtifactDataFixture[] = [];

    const start = async (
      limits?: Parameters<typeof ArtifactDataFixture.start>[1],
      clock?: Clock,
    ) => {
      const fixture = await ArtifactDataFixture.start(ada, limits, openStorage, clock);
      fixtures.push(fixture);
      await fixture.declare(ada, declaration);
      return fixture;
    };

    afterAll(async () => {
      await Promise.all(fixtures.map((fixture) => fixture.close()));
    }, contractTimeoutMilliseconds);

    describe.sequential("documents, areas, and pages", () => {
      let fixture: ArtifactDataFixture;

      beforeAll(async () => {
        fixture = await start();
      }, contractTimeoutMilliseconds);

      /** The counters, computed again from the stored documents. */
      const countedRows = () => fixture.rows(`
        SELECT CAST(count(*) AS INTEGER) AS documents,
          CAST(coalesce(sum(size_bytes), 0) AS INTEGER) AS bytes
        FROM artifact_documents
        WHERE artifact_id = '${fixture.artifact.id}'
      `);

      const expectExactCounters = async () => {
        const [counted] = await countedRows();
        const usage = usageSchema.parse(await fixture.usage(ada));
        expect({bytes: usage.documentBytes, documents: usage.documentCount})
          .toEqual({...counted});
      };

      test("a value and its exact characters return after a write, a replacement, and a merge", async () => {
        const text = "é 漢字 😀 \u0000 \u001f \" \\ ' \ud800";
        const value = {
          list: [1, -0.5, 1e21, null, true, {deep: []}],
          text,
          "": {"$1": "?"},
        };
        expect(await fixture.set(ada, "board", "exact", value, {expectedRevision: 0}))
          .toMatchObject({collection: "board", id: "exact", revision: 1});
        const stored = await fixture.get(ben, "board", "exact");
        expect(stored).toMatchObject({
          author: expect.stringMatching(/^vis_/u),
          collection: "board",
          id: "exact",
          revision: 1,
          value,
        });
        await expectExactCounters();
        expect(await fixture.merge(ben, "board", "exact", {list: null, more: text}))
          .toMatchObject({revision: 2});
        expect(await fixture.get(ada, "board", "exact")).toEqual({
          ...z.object({}).loose().parse(stored),
          revision: 2,
          updatedAt: expect.any(String),
          value: {"": {"$1": "?"}, more: text, text},
        });
        await expectExactCounters();
        expect(await fixture.delete(ada, "board", "exact", {expectedRevision: 2}))
          .toEqual({existed: true});
        expect(await fixture.get(ada, "board", "exact")).toBe("DocumentNotFound");
        await expectExactCounters();
        // The deletion has revision 3, and a new document never repeats a revision.
        expect(await fixture.set(ada, "board", "exact", {}, {expectedRevision: 0}))
          .toMatchObject({revision: 4});
        await fixture.delete(ada, "board", "exact");
      });

      test("the last answer of each person stays with its declaration, and a stale answer changes nothing", async () => {
        const consenting = browserPerson("contract-consenting");
        const visitors = () => fixture.rows(`
          SELECT visitor_id FROM artifact_visitors
          WHERE principal_id = '${consenting.id}'
        `);
        expect(await fixture.consent(consenting)).toBe("required");
        expect(await fixture.answer(consenting, false)).toMatchObject({consent: "refused"});
        expect(await fixture.consent(consenting)).toBe("refused");
        expect(await fixture.set(consenting, "board", "refused", {})).toBe("ConsentRequired");
        const [visitor] = await visitors();
        expect(visitor).toEqual({visitor_id: expect.stringMatching(/^vis_/u)});
        expect(await fixture.answer(consenting, true)).toMatchObject({consent: "granted"});
        expect(await fixture.set(consenting, "board", "accepted", {}))
          .toMatchObject({id: "accepted"});
        // The answer and the documents of a person use one visitor ID.
        expect(await visitors()).toEqual([visitor]);
        expect(await fixture.get(ada, "board", "accepted"))
          .toMatchObject({author: visitor?.["visitor_id"]});

        expect(await fixture.answer(consenting, false, "0".repeat(64)))
          .toBe("ConsentRequired");
        expect(await fixture.consent(consenting)).toBe("granted");
        await fixture.delete(consenting, "board", "accepted");
      });

      test("RTM-014: only the people who accepted this declaration are listed, and the email answer is separate", async () => {
        const [first, second, refusing] = ["first", "second", "refusing"]
          .map((label) => browserPerson(`contract-listed-${label}`));
        if (first === undefined || second === undefined || refusing === undefined) {
          throw new Error("The test needs three people.");
        }
        const {close, documents, repository} = await fixture.storage.connect();
        try {
          const {id: artifactId, projectId} = fixture.artifact;
          const {declarationHash} = await repository.findRuntime(projectId, artifactId);
          if (declarationHash === null) throw new Error("No declaration is stored.");
          const record = (principalId: string, granted: boolean, emailGranted: boolean) =>
            documents.recordConsent({
              answeredAt: "2026-12-26T00:00:00.000Z",
              artifactId,
              declarationHash,
              emailGranted,
              granted,
              principalId,
              visitorId: `vis_${principalId}`,
            });
          await record(first.id, true, true);
          await record(second.id, true, false);
          await record(refusing.id, false, false);
          expect(await documents.findConsent(artifactId, first.id))
            .toMatchObject({emailGranted: true, granted: true});
          expect(await documents.findConsent(artifactId, second.id))
            .toMatchObject({emailGranted: false, granted: true});
          const listed = await documents.listAcceptedVisitors(artifactId, declarationHash);
          const ours = listed.filter(({principalId}) =>
            principalId.startsWith("contract-listed-"));
          expect(ours.map(({principalId}) => principalId).toSorted())
            .toEqual([first.id, second.id]);
          expect(ours).toContainEqual({
            principalId: first.id,
            visitorId: `vis_${first.id}`,
          });
          await record(first.id, true, false);
          expect(await documents.findConsent(artifactId, first.id))
            .toMatchObject({emailGranted: false});
          expect(await documents.listAcceptedVisitors(artifactId, "0".repeat(64)))
            .toEqual([]);
        } finally {
          await close();
        }
      });

      test("each personal area is separate from the shared area and from other people", async () => {
        await fixture.set(ada, "votes", "same", {from: "shared"});
        await fixture.set(ada, "votes", "same", {from: "ada"}, personal);
        await fixture.set(ben, "votes", "same", {from: "ben"}, personal);
        expect(await Promise.all([
          fixture.get(ben, "votes", "same"),
          fixture.get(ada, "votes", "same", "personal"),
          fixture.get(ben, "votes", "same", "personal"),
        ])).toMatchObject([
          {value: {from: "shared"}},
          {value: {from: "ada"}},
          {value: {from: "ben"}},
        ]);
        expect(await fixture.collections(ben)).toEqual([
          {collection: "board", documentCount: 0},
          {collection: "votes", documentCount: 1},
        ]);
        expect(await fixture.collections(ben, "personal"))
          .toEqual([{collection: "votes", documentCount: 1}]);
        expect(await fixture.delete(ada, "votes", "same", personal))
          .toEqual({existed: true});
        expect(await fixture.get(ben, "votes", "same", "personal"))
          .toMatchObject({value: {from: "ben"}});
        await expectExactCounters();
      });

      test("a list sorts IDs by their bytes and ends a page before 1 MiB", async () => {
        const ids = ["B", "Z", "a", "a-1", "a.1", "a1", "a_1", "b"];
        await Promise.all(ids.map((id) => fixture.set(ada, "board", id, {id})));
        expect(await fixture.list(ben, "board", {limit: 3})).toMatchObject({
          documents: [{id: "B"}, {id: "Z"}, {id: "a"}],
          nextAfter: "a",
        });
        expect(await fixture.list(ben, "board", {after: "a", limit: 5})).toMatchObject({
          documents: [{id: "a-1"}, {id: "a.1"}, {id: "a1"}, {id: "a_1"}, {id: "b"}],
          nextAfter: null,
        });
        expect(await fixture.list(ben, "board", {after: "b"})).toEqual(emptyPage);

        // Four documents of 256 KiB fill one page exactly.
        const large = valueOfSize(256 * 1024);
        await Promise.all(["1", "2", "3", "4", "5"].map((id) =>
          fixture.set(ada, "large", id, large, personal)
        ));
        expect(await fixture.list(ada, "large", personal)).toMatchObject({
          documents: [{id: "1"}, {id: "2"}, {id: "3"}, {id: "4"}],
          nextAfter: "4",
        });
        expect(await fixture.list(ada, "large", {...personal, after: "4"}))
          .toMatchObject({documents: [{id: "5"}], nextAfter: null});
        await expectExactCounters();
      });

      /** Read each page of a query, three documents at a time. */
      const queriedIds = async (
        query: Partial<DocumentQuery>,
        cursor?: string,
      ): Promise<readonly string[]> => {
        const options = {...personal, ...query, limit: 3};
        const page = queryPageSchema.parse(await fixture.query(
          ada,
          "queries",
          cursor === undefined ? options : {...options, cursor},
        ));
        const ids = page.documents.map(({id}) => id);
        return page.nextCursor === null
          ? ids
          : [...ids, ...await queriedIds(query, page.nextCursor)];
      };

      test("RTM-008: a query gives the same documents in the same order for every operator, type, and direction", async () => {
        await Promise.all(Object.entries(queryValues).map(([id, value]) =>
          fixture.set(ada, "queries", id, value, personal)
        ));
        const results = await Promise.all(queryCases.map(async ({expected, ...query}) => ({
          expected,
          ids: (await queriedIds(query)).join(" "),
          query,
        })));
        expect(results).toEqual(
          queryCases.map(({expected, ...query}) => ({expected, ids: expected, query})),
        );
      });

      test("RTM-008: a query reads every document of a collection with many documents, and ends a page before 1 MiB", async () => {
        const large = "x".repeat(200 * 1024);
        await Promise.all(idsFrom("n", 9).map((id, index) =>
          fixture.set(ada, "heavy", id, {large, rank: 9 - index}, personal)
        ));
        const byRank = {field: ["rank"], direction: "asc"} as const;
        const first = queryPageSchema.parse(
          await fixture.query(ada, "heavy", {...personal, orderBy: byRank}),
        );
        expect(first.documents.map(({id}) => id)).toEqual(["n8", "n7", "n6", "n5", "n4"]);
        const second = queryPageSchema.parse(await fixture.query(ada, "heavy", {
          ...personal,
          cursor: first.nextCursor ?? "",
          orderBy: byRank,
        }));
        expect(second.documents.map(({id}) => id)).toEqual(["n3", "n2", "n1", "n0"]);
        expect(second.nextCursor).toBeNull();
      });

      test("RTM-010: nested collections are separate, and their use adds up under the declared path", async () => {
        const nested = await fixture.sibling(ada);
        await nested.declare(ada, {
          data: {
            collections: {
              "boards": {read: "member", write: "member"},
              "boards/{board}/cards": {read: "member", write: "author"},
              "staff": {read: "manager", write: "member"},
            },
            personal: true,
          },
          version: 2,
        });
        expect(await nested.identify(ben)).toEqual({role: "member", visitorId: null});
        const none = {documentBytes: 0, documentCount: 0};
        expect(await nested.measure(ben)).toMatchObject({
          personal: none,
          shared: [{collection: "boards", ...none}, {collection: "boards/{board}/cards", ...none}],
          total: none,
        });
        const value = valueOfSize(20);
        const longId = "b".repeat(128);
        await nested.set(ada, "boards", "one", value);
        await nested.set(ben, "boards/one/cards", "same", value);
        await nested.set(ada, "boards/two/cards", "same", value);
        await nested.set(ada, `boards/${longId}/cards`, longId, value);
        await nested.set(ada, "staff", "secret", value);
        await nested.set(ada, "notes/a/parts", "same", value, personal);
        await nested.set(ben, "notes", "same", value, personal);
        expect(await nested.list(ben, "boards/one/cards"))
          .toMatchObject({documents: [{collection: "boards/one/cards", id: "same"}]});
        expect(await nested.get(ben, `boards/${longId}/cards`, longId))
          .toMatchObject({id: longId, value});
        // The document `boards` stays separate from the collections below it.
        await nested.delete(ada, "boards", "one");
        expect(await nested.collections(ben)).toEqual([
          {collection: "boards", documentCount: 0},
          {collection: `boards/${longId}/cards`, documentCount: 1},
          {collection: "boards/one/cards", documentCount: 1},
          {collection: "boards/two/cards", documentCount: 1},
        ]);
        const forMember = {
          personal: {documentBytes: 40, documentCount: 2},
          shared: [
            {collection: "boards", declared: true, ...none},
            {collection: "boards/{board}/cards", declared: true, documentBytes: 60, documentCount: 3},
          ],
          total: {documentBytes: 120, documentCount: 6},
        };
        expect(await nested.measure(ben)).toMatchObject(forMember);
        expect(await nested.as("member").measure(ada)).toMatchObject(forMember);
        const staff = {collection: "staff", documentBytes: 20, documentCount: 1};
        expect(await nested.measure(ada)).toMatchObject({
          shared: [...forMember.shared, {...staff, declared: true}],
        });
        const card = z.object({author: z.string()}).loose()
          .parse(await nested.get(ada, "boards/one/cards", "same"));
        expect(await nested.identify(ben)).toEqual({role: "member", visitorId: card.author});

        // A manager still finds the documents of a removed path.
        await nested.declare(ada, {data: {collections: {}}, version: 2});
        expect(await nested.measure(ben)).toMatchObject({shared: []});
        expect(await nested.measure(ada)).toMatchObject({shared: [
          {collection: "boards/{}/cards", declared: false, documentCount: 3},
          {...staff, declared: false},
        ]});
      });

      test("RTM-005: a retry returns the result of the last write with its key, and never replaces a later write", async () => {
        const replica = await fixture.replica();
        const key = {idempotencyKey: "contract-write-key-1"};
        const create = {...key, expectedRevision: 0};
        const [first, second] = await Promise.all([
          fixture.set(ben, "board", "retried", {n: 1}, create),
          replica.set(ben, "board", "retried", {n: 1}, create),
        ]);
        const {replayed, ...result} = writtenSchema.parse(first);
        // Both servers received the write, and one of them applied it.
        expect(second).toEqual({...result, replayed: !replayed});
        const again = {...result, replayed: true};
        expect(await fixture.set(ben, "board", "retried", {n: 1}, create)).toEqual(again);
        expect(await fixture.get(ada, "board", "retried"))
          .toMatchObject({revision: result.revision, value: {n: 1}});

        // The same key with another value, mode, or revision is not a retry.
        const reuses = [
          await fixture.set(ben, "board", "retried", {n: 2}, create),
          await fixture.merge(ben, "board", "retried", {n: 1}, create),
          await fixture.set(ben, "board", "retried", {n: 1}, {
            ...key,
            expectedRevision: result.revision,
          }),
        ];
        expect(reuses).toEqual(reuses.map(() => "IdempotencyConflict"));
        // The key belongs to one principal and to one document.
        expect(await fixture.set(ada, "board", "retried", {n: 1}, create))
          .toBe("DocumentConflict");
        expect(await fixture.set(ben, "board", "retried-too", {n: 1}, create))
          .toMatchObject({replayed: false});

        // A merge applies once, also if the retry comes from another server.
        const merge = {
          expectedRevision: result.revision,
          idempotencyKey: "contract-write-key-2",
        };
        const merged = writtenSchema.parse(
          await fixture.merge(ben, "board", "retried", {m: 1}, merge),
        );
        expect(await replica.merge(ben, "board", "retried", {m: 1}, merge))
          .toEqual({...merged, replayed: true});
        expect(await fixture.set(ben, "board", "retried", {n: 1}, create))
          .toBe("DocumentConflict");

        // A write without a key removes the stored key.
        expect(await fixture.set(ben, "board", "retried", {n: 3}))
          .toMatchObject({replayed: false});
        expect(await fixture.merge(ben, "board", "retried", {m: 1}, merge))
          .toBe("DocumentConflict");
        expect(await fixture.get(ada, "board", "retried")).toMatchObject({value: {n: 3}});
        await fixture.delete(ben, "board", "retried");
        await fixture.delete(ben, "board", "retried-too");
        await expectExactCounters();
      });

      test("only the deletion of another person's document adds an action", async () => {
        const actions = () => fixture.rows(`
          SELECT principal_id, version_id FROM actions
          WHERE action = 'delete_runtime_document'
            AND artifact_id = '${fixture.artifact.id}'
        `);
        const vote = async (id: string) => {
          const written = await fixture.set(ben, "votes", id, {choice: id});
          return z.object({revision: z.number()}).loose().parse(written).revision;
        };
        await vote("own");
        expect(await fixture.delete(ben, "votes", "own")).toEqual({existed: true});
        expect(await actions()).toEqual([]);
        const revision = await vote("other");
        expect(await fixture.delete(ada, "votes", "other", {expectedRevision: revision + 1}))
          .toBe("DocumentConflict");
        expect(await actions()).toEqual([]);
        expect(await fixture.delete(ada, "votes", "other", {expectedRevision: revision}))
          .toEqual({existed: true});
        await vote("other");
        expect(await fixture.delete(ada, "votes", "other")).toEqual({existed: true});
        const action = {
          principal_id: ada.id,
          version_id: fixture.artifact.currentVersionId,
        };
        expect(await actions()).toEqual([action, action]);
      });

      test("a change that started from an old state changes nothing", async () => {
        const {close, documents, repository} = await fixture.storage.connect();
        try {
          const {id: artifactId, projectId} = fixture.artifact;
          const {declarationHash} = await repository.findRuntime(projectId, artifactId);
          if (declarationHash === null) throw new Error("No declaration is stored.");
          const write: PutArtifactDocument = {
            address: {
              area: {artifactId, ownerPrincipalId: null, scope: "shared"},
              collection: "board",
              documentId: "conditional",
            },
            declarationHash,
            expectedRevision: null,
            limits: {
              artifactBytes: 100_000_000,
              artifactDocuments: 1_000,
              installationBytes: 100_000_000,
            },
            principalId: "contract-new-writer",
            projectId,
            sizeBytes: 2,
            valueJson: "{}",
            visitorId: "vis_contract_new_writer",
            writeKey: null,
            writtenAt: "2026-12-26T00:00:00.000Z",
          };
          const deletion = {
            action: {authorizedByPrincipalId: null, principalId: ada.id},
            address: write.address,
            declarationHash,
            deletedAt: write.writtenAt,
            projectId,
          };
          const stored = () => fixture.rows(`
            SELECT CAST(last_revision AS INTEGER) AS revision,
              CAST(document_count AS INTEGER) AS documents,
              (SELECT CAST(count(*) AS INTEGER) FROM artifact_visitors
                WHERE artifact_id = '${artifactId}') AS visitors,
              (SELECT CAST(count(*) AS INTEGER) FROM actions
                WHERE artifact_id = '${artifactId}') AS actions
            FROM artifact_runtime WHERE artifact_id = '${artifactId}'
          `);
          const otherHash = "0".repeat(64);
          const before = await stored();
          expect(await documents.putDocument({...write, expectedRevision: 1})).toBeNull();
          expect(await documents.putDocument({...write, declarationHash: otherHash}))
            .toBeNull();
          expect(await documents.putDocument({...write, projectId: "prj_other"}))
            .toBeNull();
          expect(await stored()).toEqual(before);

          const revision = await documents.putDocument(write);
          if (revision === null) throw new Error("The write did not apply.");
          const after = await stored();
          expect(await documents.putDocument(write)).toBeNull();
          expect(await documents.putDocument({...write, expectedRevision: revision + 1}))
            .toBeNull();
          expect(await documents.deleteDocument({
            ...deletion,
            expectedRevision: revision + 1,
          })).toBe(false);
          expect(await documents.deleteDocument({
            ...deletion,
            declarationHash: otherHash,
            expectedRevision: revision,
          })).toBe(false);
          expect(await stored()).toEqual(after);

          const archive = (archivedAt: string | null) =>
            repository.setProjectArchive({archivedAt, projectId});
          await archive(write.writtenAt);
          expect(await documents.putDocument({...write, expectedRevision: revision}))
            .toBeNull();
          expect(await documents.deleteDocument({...deletion, expectedRevision: revision}))
            .toBe(false);
          await archive(null);
          expect(await stored()).toEqual(after);
          expect(await documents.deleteDocument({...deletion, expectedRevision: revision}))
            .toBe(true);
        } finally {
          await close();
        }
      });

      test("RTM-009: a batch changes shared and personal documents once, also after a retry on another server", async () => {
        const replica = await fixture.replica();
        const [old, gone] = z.array(writtenSchema).parse([
          await fixture.set(ben, "board", "batch-old", {
            a: 1,
            section: {body: "one two $& three", n: 1},
          }),
          await fixture.set(ben, "votes", "batch-gone", {}),
        ]).map(({revision}) => revision);
        if (old === undefined || gone === undefined) throw new Error("A write is missing.");
        const shared = {scope: "shared"} as const;
        const writes = [
          {...shared, collection: "board", documentId: "batch-new", expectedRevision: 0, op: "set", value: {n: 1}},
          {...shared, collection: "votes", documentId: "batch-gone", expectedRevision: gone, op: "delete"},
          {
            ...shared,
            collection: "board",
            documentId: "batch-old",
            expectedRevision: old,
            field: ["section", "body"],
            newText: "$1 deux",
            oldText: "two $&",
            op: "replace_text",
          },
          {...shared, collection: "votes", documentId: "batch-absent", expectedRevision: 0, op: "delete"},
          {...personal, collection: "notes", documentId: "batch-new", expectedRevision: 0, op: "merge", value: {n: 2, x: null}},
        ] satisfies readonly BatchWrite[];
        const key = "contract-batch-key-1";
        const [first, second] = z.array(batchResultSchema).parse(await Promise.all([
          fixture.batch(ben, key, writes),
          replica.batch(ben, key, writes),
        ]));
        if (first === undefined) throw new Error("The batch has no result.");
        // Both servers received the batch, and one of them applied it.
        expect(second).toEqual({...first, replayed: !first.replayed});
        // The deletion takes the first revision of the batch.
        const firstRevision = gone + 2;
        expect(first.results.map(({existed, id, op, revision}) => [id, op, existed, revision]))
          .toEqual([
            ["batch-new", "set", false, firstRevision],
            ["batch-gone", "delete", true, null],
            ["batch-old", "replace_text", true, firstRevision + 1],
            ["batch-absent", "delete", false, null],
            ["batch-new", "merge", false, firstRevision + 2],
          ]);
        expect(await fixture.get(ada, "board", "batch-old")).toMatchObject({
          revision: firstRevision + 1,
          updatedAt: first.appliedAt,
          value: {a: 1, section: {body: "one $1 deux three", n: 1}},
        });
        expect(await fixture.get(ben, "notes", "batch-new", "personal"))
          .toMatchObject({revision: firstRevision + 2, value: {n: 2}});
        expect(await fixture.get(ada, "votes", "batch-gone")).toBe("DocumentNotFound");
        await expectExactCounters();

        // A later write does not change the answer of a retry.
        await fixture.set(ada, "board", "batch-new", {n: 3});
        expect(await replica.batch(ben, key, writes)).toEqual({...first, replayed: true});
        expect(await fixture.get(ada, "board", "batch-new")).toMatchObject({value: {n: 3}});
        expect(await fixture.batch(ben, key, writes.slice(1))).toBe("IdempotencyConflict");
        // The key belongs to one principal.
        expect(await fixture.batch(ada, key, writes))
          .toEqual({index: 0, reason: "DocumentConflict"});

        // The server forgets the batch after 24 hours. The revisions protect it.
        await fixture.execute(
          "UPDATE artifact_document_batches SET applied_at = '2026-01-01T00:00:00.000Z'",
        );
        expect(await fixture.batch(ben, key, writes))
          .toEqual({index: 0, reason: "DocumentConflict"});
        const cleanup = writes.map(({collection, documentId, scope}) =>
          ({collection, documentId, expectedRevision: null, op: "delete", scope}) as const
        );
        expect(await fixture.batch(ben, key, cleanup)).toMatchObject({replayed: false});
        expect(await fixture.rows("SELECT idempotency_key FROM artifact_document_batches"))
          .toEqual([{idempotency_key: key}]);
        await expectExactCounters();
      });

      test("RTM-009: a batch with one refused write changes no document, counter, action, or receipt", async () => {
        const {revision} = writtenSchema.parse(
          await fixture.set(ben, "votes", "refused", {text: "a b a"}),
        );
        const state = () => fixture.rows(`
          SELECT CAST(last_revision AS INTEGER) AS revision,
            CAST(document_count AS INTEGER) AS documents,
            CAST(document_bytes AS INTEGER) AS bytes,
            (SELECT CAST(count(*) AS INTEGER) FROM artifact_document_batches) AS receipts,
            (SELECT CAST(count(*) AS INTEGER) FROM actions
              WHERE artifact_id = '${fixture.artifact.id}') AS actions
          FROM artifact_runtime WHERE artifact_id = '${fixture.artifact.id}'
        `);
        const before = await state();
        const vote = {
          collection: "votes",
          documentId: "refused",
          expectedRevision: revision,
          scope: "shared",
        } as const;
        const replace = {
          ...vote,
          field: ["text"],
          newText: "c",
          oldText: "b",
          op: "replace_text",
        } as const;
        const create = createDocument("never", {});
        const refusals = await Promise.all(([
          ["DocumentConflict", ben, {...replace, expectedRevision: revision + 1}],
          ["DocumentConflict", ben, {...replace, documentId: "absent", expectedRevision: 0}],
          ["DocumentConflict", ben, {...vote, expectedRevision: revision + 1, op: "delete"}],
          ["DataAccessDenied", ada, {...vote, op: "merge", value: {}}],
          ["TextNotFound", ben, {...replace, oldText: "z"}],
          ["TextNotUnique", ben, {...replace, oldText: "a"}],
          ["InvalidDocument", ben, {...replace, oldText: ""}],
          ["InvalidDocument", ben, {...replace, field: ["absent"]}],
          ["InvalidDocument", ben, {...replace, field: ["text", "0"]}],
          // An earlier write of the batch has the same document.
          ["InvalidDocument", ben, create],
          ["InvalidDocument", ben, {...vote, op: "set", value: [1]}],
          ["DocumentTooLarge", ben, {...vote, op: "set", value: valueOfSize(256 * 1024 + 1)}],
          ["RuntimeNotDeclared", ben, {...vote, collection: "unknown", op: "set", value: {}}],
        ] as const).map(async ([reason, principal, write], index) => ({
          expected: {index: 1, reason},
          result: await fixture.batch(principal, `contract-refused-${index}`, [create, write]),
        })));
        expect(refusals.map(({result}) => result))
          .toEqual(refusals.map(({expected}) => expected));
        expect(await fixture.batch(ben, "contract-refused-size", [])).toBe("InvalidDocument");
        expect(await fixture.batch(ben, "contract-refused-size", idsFrom("n", 51).map(
          (id) => createDocument(id, {}),
        ))).toBe("InvalidDocument");
        expect(await fixture.batch(ben, "contract-refused-size", idsFrom("n", 5).map(
          (id) => createDocument(id, valueOfSize(250 * 1024)),
        ))).toBe("DocumentTooLarge");
        expect(await state()).toEqual(before);
        expect(await fixture.get(ada, "board", "never")).toBe("DocumentNotFound");

        // A manager deletes another person's document, which adds one action.
        expect(await fixture.batch(ada, "contract-refused-none", [
          {...vote, op: "delete"},
        ])).toMatchObject({replayed: false});
        const [{actions} = {actions: 0}] = before;
        expect(await state()).toMatchObject([{actions: Number(actions) + 1}]);
        await expectExactCounters();
      });

      test("the deletion of the artifact deletes every runtime row", async () => {
        await fixture.deleteArtifact(ada);
        expect(await fixture.get(ada, "votes", "same")).toBe("ArtifactNotFound");
        const tables = [
          "artifact_document_batches",
          "artifact_documents",
          "artifact_visitors",
          "artifact_runtime",
          "artifact_runtime_changes",
        ];
        const rows = await Promise.all(tables.map((table) =>
          fixture.rows(
            `SELECT artifact_id FROM ${table} WHERE artifact_id = '${fixture.artifact.id}'`,
          )
        ));
        expect(rows).toEqual(tables.map(() => []));
      });
    });

    test("a refused write leaves the counters unchanged, and a lower limit still allows reads and deletions", async () => {
      const fixture = await start({artifactBytes: 200, artifactDocuments: 3});
      await fixture.set(ada, "board", "a", valueOfSize(100));
      await fixture.set(ada, "board", "b", valueOfSize(90));
      const maximums = {maximumDocumentBytes: 200, maximumDocumentCount: 3};
      expect(await fixture.set(ben, "board", "c", valueOfSize(11))).toBe("DataQuotaExceeded");
      expect(await fixture.set(ada, "board", "b", valueOfSize(101))).toBe("DataQuotaExceeded");
      expect(await fixture.usage(ada))
        .toEqual({...maximums, documentBytes: 190, documentCount: 2});
      expect(await fixture.get(ada, "board", "b")).toMatchObject({revision: 2});
      // The refused writes took no revision.
      expect(await fixture.set(ben, "board", "c", valueOfSize(10)))
        .toMatchObject({revision: 3});
      expect(await fixture.usage(ada))
        .toEqual({...maximums, documentBytes: 200, documentCount: 3});
      await fixture.set(ada, "board", "a", valueOfSize(10));
      expect(await fixture.set(ben, "board", "d", {})).toBe("DataQuotaExceeded");
      expect(await fixture.usage(ada))
        .toEqual({...maximums, documentBytes: 110, documentCount: 3});

      const lowered = await fixture.replica({artifactBytes: 50, artifactDocuments: 1});
      expect(await lowered.set(ada, "board", "a", {})).toBe("DataQuotaExceeded");
      expect(await lowered.get(ada, "board", "b")).toMatchObject({id: "b"});
      expect(await lowered.delete(ada, "board", "b")).toEqual({existed: true});
      expect(await lowered.delete(ada, "board", "c")).toEqual({existed: true});
      expect(await lowered.set(ada, "board", "a", {})).toMatchObject({id: "a"});
      expect(await lowered.usage(ada)).toMatchObject({documentBytes: 2, documentCount: 1});
    }, contractTimeoutMilliseconds);

    test("RTM-009: the quota applies to the result of a batch and names the write that exceeds it", async () => {
      const fixture = await start({artifactBytes: 200, artifactDocuments: 3});
      await fixture.set(ada, "board", "a", valueOfSize(100));
      await fixture.set(ada, "board", "b", valueOfSize(90));
      await fixture.set(ada, "board", "c", valueOfSize(10));
      const change = {collection: "board", expectedRevision: null, scope: "shared"} as const;
      const set = (documentId: string, bytes: number) =>
        ({...change, documentId, op: "set", value: valueOfSize(bytes)}) as const;
      const remove = (documentId: string) =>
        ({...change, documentId, op: "delete"}) as const;
      const usage = async () => usageSchema.parse(await fixture.usage(ada));

      expect(await fixture.batch(ada, "contract-quota-count", [
        set("c", 9),
        set("d", 8),
      ])).toEqual({index: 1, reason: "DataQuotaExceeded"});
      expect(await fixture.batch(ada, "contract-quota-bytes", [
        set("b", 95),
        set("c", 16),
        set("a", 90),
      ])).toEqual({index: 1, reason: "DataQuotaExceeded"});
      expect(await usage()).toMatchObject({documentBytes: 200, documentCount: 3});

      // At the limit, a batch can move space from one document to another.
      expect(await fixture.batch(ada, "contract-quota-moved", [
        set("b", 150),
        set("d", 40),
        set("a", 10),
        remove("c"),
      ])).toMatchObject({results: [{revision: 5}, {revision: 6}, {revision: 7}, {revision: null}]});
      expect(await usage()).toMatchObject({documentBytes: 200, documentCount: 3});
      expect(await fixture.get(ada, "board", "a")).toMatchObject({revision: 7});
      expect(await fixture.get(ada, "board", "b")).toMatchObject({revision: 5});
    }, contractTimeoutMilliseconds);

    test("RTM-009: simultaneous batches from two servers apply completely, one after the other", async () => {
      const first = await start();
      const second = await first.replica();
      const documents = idsFrom("pair-", 2);
      const batches = await Promise.all(idsFrom("n", 6).map((key, index) =>
        (index % 2 === 0 ? first : second).batch(ada, `contract-parallel-${key}`, documents.map(
          (documentId) => ({
            collection: "board",
            documentId,
            expectedRevision: null,
            op: "merge",
            scope: "shared",
            value: {[key]: true, last: key},
          }) as const,
        ))
      ));
      expect(batches.map((batch) => batchResultSchema.safeParse(batch).success))
        .toEqual(batches.map(() => true));
      const [left, right] = z.array(z.object({value: z.object({}).loose()}).loose()).parse(
        await Promise.all(documents.map((id) => first.get(ben, "board", id))),
      );
      expect(Object.keys(left?.value ?? {})).toHaveLength(7);
      expect(left?.value).toEqual(right?.value);
    }, contractTimeoutMilliseconds);

    test("writes from two servers never exceed the quota, and one expected revision wins once", async () => {
      const first = await start({artifactBytes: 1_000, artifactDocuments: 12});
      const second = await first.replica();
      const contest = async (expectedRevision: number) => {
        const results = await Promise.all(
          [first, second, first, second, first, second].map((server) =>
            server.set(ada, "board", "contested", {}, {expectedRevision})
          ),
        );
        expect(results.filter((result) => result === "DocumentConflict"))
          .toHaveLength(5);
      };
      await contest(0);
      await contest(1);

      const ids = [...idsFrom("first-", 10), ...idsFrom("second-", 10)];
      const created = await Promise.all(ids.map((id, index) =>
        (index < 10 ? first : second).set(ada, "board", id, {id})
      ));
      expect(created.filter((result) => result === "DataQuotaExceeded")).toHaveLength(9);
      const revisions = z.array(z.object({revision: z.number()}).loose()).length(11)
        .parse(created.filter((result) => result !== "DataQuotaExceeded"))
        .map(({revision}) => revision);
      expect(revisions.toSorted((left, right) => left - right))
        .toEqual(Array.from({length: 11}, (_, index) => index + 3));
      await Promise.all(ids.map((id) => second.delete(ada, "board", id)));
      expect(await second.usage(ada)).toMatchObject({documentBytes: 2, documentCount: 1});

      // Only three of the ten documents of 300 bytes fit.
      const large = await Promise.all(idsFrom("large-", 10).map((id, index) =>
        (index % 2 === 0 ? first : second).set(ada, "board", id, valueOfSize(300))
      ));
      expect(large.filter((result) => result === "DataQuotaExceeded")).toHaveLength(7);
      expect(await second.usage(ada)).toMatchObject({documentBytes: 902, documentCount: 4});
    }, contractTimeoutMilliseconds);

    test("RTM-011: two servers use one count for the writes of each principal in each artifact and minute", async () => {
      const clock = new TestClock("2026-12-26T12:00:59.500Z");
      const ahead = new TestClock("2026-12-26T12:00:59.900Z");
      const first = await start({writesPerMinute: 6}, clock);
      const second = await first.replica(undefined, ahead);
      // Each kind of write counts, also if the server refuses it.
      expect(await note(first, "a")).toMatchObject({revision: 1});
      expect(await second.set(ada, "votes", "mine", {}, personal)).toMatchObject({revision: 2});
      expect(await first.set(ada, "board", "a", {}, {expectedRevision: 9}))
        .toBe("DocumentConflict");
      expect(await second.delete(ada, "board", "a")).toEqual({existed: true});
      const pair = [createDocument("b", {}), createDocument("c", {})];
      expect(await first.batch(ada, "contract-rate-batch-1", pair))
        .toMatchObject({replayed: false});
      expect(await note(second, "d")).toBe("DataRateLimited");
      expect(await first.batch(ada, "contract-rate-batch-1", pair)).toBe("DataRateLimited");
      expect(await second.merge(ada, "board", "b", {})).toBe("DataRateLimited");
      expect(await first.delete(ada, "board", "b")).toBe("DataRateLimited");
      expect(await second.get(ada, "board", "b")).toMatchObject({revision: 4});

      // Another person and another artifact have their own count.
      expect(await note(first, "ben", ben)).toMatchObject({id: "ben"});
      const other = await first.sibling(ada);
      await other.declare(ada, declaration);
      expect(await note(other, "a")).toMatchObject({revision: 1});

      // The clock of the second server reaches the next minute first.
      ahead.set("2026-12-26T12:01:00.100Z");
      expect(await note(second, "next-1")).toMatchObject({id: "next-1"});
      expect(await note(first, "next-2")).toMatchObject({id: "next-2"});
      clock.set("2026-12-26T12:01:00.200Z");
      const parallel = await Promise.all(idsFrom("parallel-", 8).map((id, index) =>
        note(index % 2 === 0 ? first : second, id)
      ));
      expect(parallel.filter((result) => result === "DataRateLimited")).toHaveLength(4);
      ahead.set("2026-12-26T12:02:00.000Z");
      clock.set("2026-12-26T12:02:00.000Z");
      expect(await note(first, "last")).toMatchObject({id: "last"});
      expect(await first.rows(`
        SELECT CAST(write_count AS INTEGER) AS writes
        FROM artifact_document_write_counts
        WHERE artifact_id = '${first.artifact.id}' ORDER BY principal_id
      `)).toEqual([{writes: 1}, {writes: 1}]);
    }, contractTimeoutMilliseconds);

    test("RTM-011: a write above the size limit of the installation changes nothing in any artifact", async () => {
      const first = await start({installationBytes: 300});
      const second = await first.sibling(ada);
      await second.declare(ada, declaration);
      await first.set(ada, "board", "a", valueOfSize(200));
      await second.set(ada, "board", "b", valueOfSize(90));
      const usage = async () => [await first.usage(ada), await second.usage(ada)];
      const before = await usage();

      expect(await second.set(ada, "board", "c", valueOfSize(11))).toBe("DataQuotaExceeded");
      expect(await first.set(ada, "board", "a", valueOfSize(211))).toBe("DataQuotaExceeded");
      expect(await second.batch(ada, "contract-installation-1", [
        createDocument("d", valueOfSize(8)),
        createDocument("e", valueOfSize(8)),
        createDocument("f", {}),
      ])).toEqual({index: 1, reason: "DataQuotaExceeded"});
      expect(await usage()).toEqual(before);
      expect(await second.list(ada, "board")).toMatchObject({documents: [{id: "b", revision: 1}]});

      // The refused writes took no revision, and a write can use the last byte.
      expect(await second.set(ada, "board", "c", valueOfSize(10)))
        .toMatchObject({revision: 2});
      const lowered = await first.replica({installationBytes: 50});
      expect(await lowered.set(ada, "board", "a", {})).toBe("DataQuotaExceeded");
      expect(await lowered.get(ada, "board", "a")).toMatchObject({revision: 1});
      expect(await lowered.batch(ada, "contract-installation-2", [
        {collection: "board", documentId: "a", expectedRevision: 1, op: "delete", scope: "shared"},
      ])).toMatchObject({results: [{existed: true}]});
      expect(await second.set(ada, "board", "d", valueOfSize(200)))
        .toMatchObject({revision: 3});
    }, contractTimeoutMilliseconds);

    test("RTM-012: each write and each deletion gives its collection a new revision", async () => {
      const first = await start();
      const second = await first.replica();
      /** Run one change on the second server, and list what a person sees. */
      const after = async (change: () => Promise<object | string>, reader = ada) => {
        const {revision} = changesSchema.parse(await first.changes(reader, null));
        await change();
        const changes = changesSchema.parse(await first.changes(reader, revision));
        return {collections: changes.collections, taken: changes.revision - revision};
      };

      expect(await first.changes(ada, null)).toEqual({collections: [], revision: 0});
      expect(await after(() => note(second, "a")))
        .toEqual({collections: [sharedCollection("board")], taken: 1});
      expect(await after(() => second.merge(ben, "board", "a", {n: 1})))
        .toEqual({collections: [sharedCollection("board")], taken: 1});
      // Another person learns that the artifact changed, but not where.
      const draft = () => second.set(ben, "drafts", "mine", {}, personal);
      expect(await after(draft)).toEqual({collections: [], taken: 1});
      expect(await after(draft, ben))
        .toEqual({collections: [{collection: "drafts", scope: "personal"}], taken: 1});
      expect(await after(() => second.delete(ada, "board", "a")))
        .toEqual({collections: [sharedCollection("board")], taken: 1});
      expect(await after(() => second.delete(ada, "board", "a")))
        .toEqual({collections: [], taken: 0});
      expect(await after(() => second.set(ada, "board", "a", {}, {expectedRevision: 9})))
        .toEqual({collections: [], taken: 0});
      await second.set(ada, "votes", "old", {});
      expect(await after(() => second.batch(ada, "contract-revision-batch", [
        createDocument("large", valueOfSize(100)),
        createDocument("small", {}),
        {collection: "votes", documentId: "old", expectedRevision: null, op: "delete", scope: "shared"},
      ]))).toEqual({collections: [sharedCollection("board"), sharedCollection("votes")], taken: 3});
      // The last revision of a collection is the highest one of its documents.
      const {revision} = changesSchema.parse(await first.changes(ada, null));
      expect(await first.changes(ada, revision - 1))
        .toEqual({collections: [sharedCollection("board")], revision});
      expect(await first.changes(ada, revision + 1))
        .toEqual({collections: null, revision});

      // The server forgets the empty collection after 1,000 more revisions.
      await first.execute(
        "UPDATE artifact_runtime SET last_revision = last_revision + 1000",
      );
      expect(await first.changes(ada, revision))
        .toMatchObject({collections: [], revision: revision + 1000});
      await second.delete(ada, "board", "small");
      expect(await first.changes(ada, revision))
        .toEqual({collections: null, revision: revision + 1001});
      expect(await first.rows(
        "SELECT collection FROM artifact_collection_revisions ORDER BY collection",
      )).toEqual([{collection: "board"}, {collection: "drafts"}]);
    }, contractTimeoutMilliseconds);

    test("simultaneous merges from two servers into one document all apply", async () => {
      const first = await start();
      const second = await first.replica();
      const names = idsFrom("n", 8);
      const merged = await Promise.all(names.map((key, index) =>
        (index % 2 === 0 ? first : second).merge(ben, "board", "tally", {[key]: true})
      ));
      expect(merged.filter((result) => result === "DocumentConflict")).toEqual([]);
      expect(await first.get(ada, "board", "tally")).toMatchObject({
        revision: names.length,
        value: Object.fromEntries(names.map((key) => [key, true])),
      });
    }, contractTimeoutMilliseconds);

    test("the deletion of an artifact succeeds during writes and leaves no document", async () => {
      const first = await start();
      const second = await first.replica();
      const votes = idsFrom("vote-", 12);
      await Promise.all(votes.map((id) => first.set(ben, "votes", id, {id})));
      const [, ...changes] = await Promise.all([
        first.deleteArtifact(ada),
        ...votes.flatMap((id) => [
          second.delete(ada, "votes", id),
          second.set(ben, "board", id, {id}),
          second.answer(browserPerson(id), true),
        ]),
      ]);
      // Each change either applied or found that the artifact is gone. An answer
      // that finds no declaration to store reports `ConsentRequired`.
      z.array(z.union([
        z.literal(["ArtifactNotFound", "ConsentRequired", "RuntimeNotDeclared"]),
        z.object({}).loose(),
      ])).length(36).parse(changes);
      expect(await first.rows(
        `SELECT artifact_id FROM artifact_runtime WHERE artifact_id = '${first.artifact.id}'`,
      )).toEqual([]);
      expect(await first.rows("SELECT collection FROM artifact_collection_revisions"))
        .toEqual([]);
    }, contractTimeoutMilliseconds);
  });
}
