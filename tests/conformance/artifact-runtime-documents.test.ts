import {afterEach, beforeEach, describe, expect, test} from "vitest";
import {z} from "zod";

import type {ArtifactDocument, DocumentValue} from "../../src/core/artifact-data.js";
import {membershipRoles, principalCapabilities} from "../../src/core/identity.js";
import {
  ArtifactDataFixture,
  browserPerson,
  serviceKey,
} from "../support/artifact-data.js";

const declaration = {
  data: {
    collections: {
      answers: {read: "manager", write: "author"},
      board: {read: "member", write: "member"},
      config: {read: "public", write: "manager"},
      votes: {read: "member", write: "author"},
    },
    personal: true,
  },
  version: 1,
};

const ada = browserPerson("ada");
const ben = browserPerson("ben");
const cyd = browserPerson("cyd");
const administrator = browserPerson("root", membershipRoles.administrator);
const noDocuments = {documents: [], nextAfter: null};

/** Limits that a test can reach with a few small documents. */
const smallLimits = {artifactBytes: 200, artifactDocuments: 4, documentBytes: 100};
const maximums = {maximumDocumentBytes: 200, maximumDocumentCount: 4};

/** A value whose stored JSON has exactly this many bytes. */
const valueOfSize = (bytes: number) => ({t: "x".repeat(bytes - 8)});

/** A value with exactly this many nested objects. */
const nested = (levels: number) =>
  JSON.parse(`${'{"a":'.repeat(levels - 1)}{}${"}".repeat(levels - 1)}`);

const documentSchema = z.object({
  author: z.string().startsWith("vis_"),
  collection: z.string(),
  createdAt: z.string(),
  id: z.string(),
  revision: z.number(),
  updatedAt: z.string(),
  value: z.custom<DocumentValue>(),
}).strict();

/** Fail unless the read returned a document. */
async function readDocument(
  read: Promise<ArtifactDocument | string>,
): Promise<ArtifactDocument> {
  return documentSchema.parse(await read);
}

describe("artifact runtime documents", () => {
  let fixture: ArtifactDataFixture;

  beforeEach(async () => {
    fixture = await ArtifactDataFixture.start(ada, smallLimits);
    await fixture.declare(ada, declaration);
  });

  afterEach(() => fixture.close());

  const deletionActions = () => fixture.rows(`
    SELECT principal_id AS principalId, artifact_id AS artifactId, version_id AS versionId
    FROM actions WHERE action = 'delete_runtime_document'
  `);

  test("RTM-002-B: two members share a collection, keep separate personal documents, and get increasing revisions until the artifact is deleted", async () => {
    expect(await fixture.set(ada, "board", "plan", {step: 1}))
      .toMatchObject({collection: "board", id: "plan", revision: 1});
    expect(await fixture.set(ben, "board", "notes", {text: "hi"}))
      .toMatchObject({revision: 2});
    const plan = await readDocument(fixture.get(ben, "board", "plan"));
    const notes = await readDocument(fixture.get(ada, "board", "notes"));
    expect(plan).toMatchObject({revision: 1, value: {step: 1}});
    expect(notes).toMatchObject({revision: 2, value: {text: "hi"}});
    expect(plan.author).not.toBe(notes.author);
    // A random visitor ID can contain the letters of a name, but not as a word.
    expect(JSON.stringify([plan, notes])).not.toMatch(/\b(?:ada|ben)\b/u);

    expect(await fixture.merge(ben, "board", "plan", {step: 2}, {expectedRevision: 1}))
      .toMatchObject({revision: 3});
    expect(await fixture.get(ada, "board", "plan")).toEqual({
      ...plan,
      revision: 3,
      updatedAt: expect.any(String),
      value: {step: 2},
    });

    const personal = {scope: "personal"} as const;
    expect(await fixture.set(ada, "board", "plan", {mine: "ada"}, personal))
      .toMatchObject({revision: 4});
    expect(await fixture.set(ben, "board", "plan", {mine: "ben"}, personal))
      .toMatchObject({revision: 5});
    expect(await fixture.get(ada, "board", "plan", "personal"))
      .toMatchObject({author: plan.author, revision: 4, value: {mine: "ada"}});
    expect(await fixture.get(ben, "board", "plan", "personal"))
      .toMatchObject({author: notes.author, revision: 5, value: {mine: "ben"}});
    expect(await fixture.get(ada, "board", "plan"))
      .toMatchObject({revision: 3, value: {step: 2}});

    // A deleted and created document never repeats a revision. The deletion has
    // revision 6.
    expect(await fixture.delete(ben, "board", "notes")).toEqual({existed: true});
    expect(await fixture.set(ben, "board", "notes", {text: "again"}))
      .toMatchObject({revision: 7});
    expect(await fixture.usage(cyd)).toEqual({
      ...maximums,
      documentBytes: ['{"step":2}', '{"mine":"ada"}', '{"mine":"ben"}', '{"text":"again"}']
        .join("").length,
      documentCount: 4,
    });

    await fixture.deleteArtifact(ada);
    expect(await fixture.get(ada, "board", "plan")).toBe("ArtifactNotFound");
    expect(await fixture.set(ada, "board", "plan", {})).toBe("ArtifactNotFound");
    expect(await fixture.rows(`
      SELECT (SELECT count(*) FROM artifact_documents) AS documents,
        (SELECT count(*) FROM artifact_visitors) AS visitors,
        (SELECT count(*) FROM artifact_runtime) AS runtimes
    `)).toEqual([{documents: 0, runtimes: 0, visitors: 0}]);
  });

  test("RTM-002-F: refused writes change no document or counter, and no manager reaches another person's personal area", async () => {
    await fixture.set(ada, "votes", "ada", {choice: "a"});
    await fixture.set(ada, "config", "main", {open: true});
    await fixture.set(ben, "board", "private", {secret: "ben"}, {scope: "personal"});
    const storedRows = () => fixture.rows(`
      SELECT runtime.last_revision, runtime.document_count, runtime.document_bytes,
        document.scope, document.collection, document.document_id,
        document.value_json, document.revision
      FROM artifact_runtime AS runtime
      JOIN artifact_documents AS document USING (artifact_id)
      ORDER BY document.revision
    `);
    const before = await storedRows();
    expect(before).toHaveLength(3);

    const refusals = {
      "a member replaces another person's vote":
        await fixture.set(ben, "votes", "ada", {choice: "b"}),
      "a member merges into another person's vote":
        await fixture.merge(ben, "votes", "ada", {choice: "b"}),
      "a member deletes another person's vote":
        await fixture.delete(ben, "votes", "ada"),
      "a manager replaces another person's vote":
        await fixture.set(administrator, "votes", "ada", {choice: "b"}),
      "a member writes to a manager collection":
        await fixture.set(ben, "config", "other", {}),
      "a member deletes from a manager collection":
        await fixture.delete(ben, "config", "main"),
      "a write uses a stale revision":
        await fixture.set(ada, "config", "main", {open: false}, {expectedRevision: 1}),
      "a creation finds the document":
        await fixture.set(ada, "config", "main", {}, {expectedRevision: 0}),
      "an update does not find the document":
        await fixture.set(ada, "config", "none", {}, {expectedRevision: 9}),
      "a deletion uses a stale revision":
        await fixture.delete(ada, "config", "main", {expectedRevision: 1}),
      "a document exceeds its size":
        await fixture.set(ada, "board", "large", valueOfSize(101)),
      "a merge makes a document exceed its size":
        await fixture.merge(ada, "config", "main", valueOfSize(95)),
    };
    expect(refusals).toEqual({
      "a member replaces another person's vote": "DataAccessDenied",
      "a member merges into another person's vote": "DataAccessDenied",
      "a member deletes another person's vote": "DataAccessDenied",
      "a manager replaces another person's vote": "DataAccessDenied",
      "a member writes to a manager collection": "DataAccessDenied",
      "a member deletes from a manager collection": "DataAccessDenied",
      "a write uses a stale revision": "DocumentConflict",
      "a creation finds the document": "DocumentConflict",
      "an update does not find the document": "DocumentConflict",
      "a deletion uses a stale revision": "DocumentConflict",
      "a document exceeds its size": "DocumentTooLarge",
      "a merge makes a document exceed its size": "DocumentTooLarge",
    });
    expect(await storedRows()).toEqual(before);

    // The owner and an administrator get their own empty areas, never Ben's.
    const [adaView, administratorView] = await Promise.all(
      [ada, administrator].map(async (manager) => ({
        collections: await fixture.collections(manager, "personal"),
        deletion: await fixture.delete(manager, "board", "private", {scope: "personal"}),
        document: await fixture.get(manager, "board", "private", "personal"),
        documents: await fixture.list(manager, "board", {scope: "personal"}),
      })),
    );
    expect(adaView).toEqual({
      collections: [],
      deletion: {existed: false},
      document: "DocumentNotFound",
      documents: noDocuments,
    });
    expect(administratorView).toEqual(adaView);
    expect(await storedRows()).toEqual(before);

    // The size quota: 14 + 13 + 16 bytes are in use.
    expect(await fixture.usage(ada))
      .toEqual({...maximums, documentBytes: 43, documentCount: 3});
    expect(await fixture.set(ada, "board", "first", valueOfSize(100)))
      .toMatchObject({revision: 4});
    const nearlyFull = await storedRows();
    expect(await fixture.set(ada, "config", "main", valueOfSize(71)))
      .toBe("DataQuotaExceeded");
    expect(await storedRows()).toEqual(nearlyFull);
    expect(await fixture.set(ada, "config", "main", valueOfSize(70)))
      .toMatchObject({revision: 5});

    // The count quota: 4 documents are the limit.
    await fixture.delete(ada, "board", "first");
    await fixture.set(ada, "board", "first", {});
    const full = await storedRows();
    expect(await fixture.set(cyd, "board", "second", {})).toBe("DataQuotaExceeded");
    expect(await fixture.set(cyd, "board", "own", {}, {scope: "personal"}))
      .toBe("DataQuotaExceeded");
    expect(await storedRows()).toEqual(full);
  });

  test("an access level decides who reads a collection and which collections a list shows", async () => {
    await fixture.set(ben, "answers", "ben", {score: 3});
    await fixture.set(ben, "votes", "ben", {choice: "b"});
    expect(await fixture.get(ben, "answers", "ben")).toBe("DataAccessDenied");
    expect(await fixture.list(ben, "answers")).toBe("DataAccessDenied");
    expect(await fixture.get(ada, "answers", "ben")).toMatchObject({value: {score: 3}});
    expect(await fixture.collections(ben)).toEqual([
      {collection: "board", documentCount: 0},
      {collection: "config", documentCount: 0},
      {collection: "votes", documentCount: 1},
    ]);
    expect(await fixture.collections(administrator)).toEqual([
      {collection: "answers", documentCount: 1},
      {collection: "board", documentCount: 0},
      {collection: "config", documentCount: 0},
      {collection: "votes", documentCount: 1},
    ]);
    // A write result does not contain the value that the writer cannot read.
    const merged = await fixture.merge(ben, "answers", "ben", {more: 1});
    expect(merged).toEqual({
      collection: "answers",
      id: "ben",
      replayed: false,
      revision: 3,
      updatedAt: expect.any(String),
    });
  });

  test("only the deletion of another person's document adds an action", async () => {
    await fixture.set(ben, "votes", "ben", {choice: "b"});
    await fixture.set(cyd, "votes", "cyd", {choice: "c"});
    expect(await fixture.delete(cyd, "votes", "cyd")).toEqual({existed: true});
    expect(await deletionActions()).toEqual([]);
    expect(await fixture.delete(ada, "votes", "ben", {expectedRevision: 1}))
      .toEqual({existed: true});
    expect(await fixture.delete(ada, "votes", "ben", {expectedRevision: 1}))
      .toEqual({existed: false});
    expect(await deletionActions()).toEqual([{
      artifactId: fixture.artifact.id,
      principalId: "ada",
      versionId: fixture.artifact.currentVersionId,
    }]);
  });

  test("documents stay reachable for removal after the declaration drops them", async () => {
    await fixture.set(ben, "board", "old", {});
    await fixture.set(ben, "drafts", "mine", {}, {scope: "personal"});
    const undeclared = "RuntimeNotDeclared";

    await fixture.declare(ada, {data: {collections: {}}, version: 1});
    expect(await fixture.get(ben, "board", "old")).toBe(undeclared);
    expect(await fixture.list(ben, "board")).toBe(undeclared);
    expect(await fixture.delete(ben, "board", "old")).toBe(undeclared);
    expect(await fixture.set(ada, "board", "new", {})).toBe(undeclared);
    expect(await fixture.set(ben, "drafts", "new", {}, {scope: "personal"}))
      .toBe(undeclared);
    expect(await fixture.get(ada, "board", "none")).toBe(undeclared);
    expect(await fixture.list(ada, "other")).toBe(undeclared);
    expect(await fixture.collections(ada)).toEqual([{collection: "board", documentCount: 1}]);

    await fixture.declare(ada, null);
    expect(await fixture.collections(ben)).toBe(undeclared);
    expect(await fixture.collections(cyd, "personal")).toBe(undeclared);
    expect(await fixture.get(ada, "board", "old")).toMatchObject({id: "old"});
    expect(await fixture.usage(ben)).toMatchObject({documentCount: 2});
    expect(await fixture.delete(ada, "board", "old")).toEqual({existed: true});
    expect(await fixture.collections(ben, "personal"))
      .toEqual([{collection: "drafts", documentCount: 1}]);
    expect(await fixture.delete(ben, "drafts", "mine", {scope: "personal"}))
      .toEqual({existed: true});
    expect(await fixture.usage(ben)).toMatchObject({documentBytes: 0, documentCount: 0});
  });

  test("a merge follows JSON Merge Patch and a write refuses names and values that are not valid", async () => {
    await fixture.merge(ada, "board", "doc", {keep: 1, list: [1, 2], nest: {a: 1, b: null}});
    await fixture.merge(ada, "board", "doc", {list: [3], nest: {a: null, c: {d: 2}}});
    expect(await fixture.get(ada, "board", "doc"))
      .toMatchObject({value: {keep: 1, list: [3], nest: {c: {d: 2}}}});
    await fixture.set(ada, "board", "doc", {only: null});
    expect((await readDocument(fixture.get(ada, "board", "doc"))).value)
      .toEqual({only: null});

    // Member names of the object prototype are ordinary data.
    await fixture.set(ada, "board", "doc", JSON.parse('{"a":1}'));
    await fixture.merge(ada, "board", "doc", JSON.parse('{"__proto__":{"b":2}}'));
    expect(JSON.stringify((await readDocument(fixture.get(ada, "board", "doc"))).value))
      .toBe('{"a":1,"__proto__":{"b":2}}');
    expect(await fixture.set(ada, "constructor", "doc", {})).toBe("RuntimeNotDeclared");

    const answers = await Promise.all([
      ...["Board", "", "a b", "../board", "a".repeat(65)].map((name) =>
        fixture.set(ada, name, "doc", {})
      ),
      ...["", ".hidden", "a/b", "é", "a".repeat(129)].map((id) =>
        fixture.set(ada, "board", id, {})
      ),
      ...[null, [], "text", 1, nested(33), nested(20_000)].map((value) =>
        fixture.set(ada, "board", "doc", value)
      ),
      fixture.set(ada, "board", "doc", {}, {expectedRevision: -1}),
      fixture.set(ada, "board", "doc", {}, {expectedRevision: 1.5}),
    ]);
    expect(answers).toEqual(answers.map(() => "InvalidDocument"));
  });

  test("a key, a hidden artifact, and an archived project give no more than their access", async () => {
    await fixture.set(ben, "votes", "ben", {choice: "b"});
    const reader = serviceKey("reader", [principalCapabilities.readArtifacts]);
    const release = serviceKey("release", [principalCapabilities.manageAnyArtifact]);
    const unscoped = serviceKey("unscoped", []);
    const writer = serviceKey("writer", [
      principalCapabilities.readArtifacts,
      principalCapabilities.writeArtifactData,
    ]);
    const writeOnly = serviceKey("write-only", [principalCapabilities.writeArtifactData]);
    expect(await fixture.get(reader, "votes", "ben")).toMatchObject({value: {choice: "b"}});
    expect(await fixture.list(reader, "answers")).toBe("DataAccessDenied");
    expect(await fixture.list(release, "answers")).toEqual(noDocuments);
    expect(await fixture.get(unscoped, "votes", "ben")).toBe("AuthorizationDenied");
    expect(await fixture.set(release, "votes", "bot", {}, {expectedRevision: 0}))
      .toBe("AuthorizationDenied");
    expect(await fixture.set(writeOnly, "votes", "bot", {}, {expectedRevision: 0}))
      .toBe("AuthorizationDenied");
    expect(await fixture.set(writer, "votes", "ben", {}, {expectedRevision: 1}))
      .toBe("DataAccessDenied");
    expect(await fixture.set(writer, "votes", "bot", {}, {expectedRevision: 0}))
      .toMatchObject({revision: 2});
    expect(await fixture.collections(release, "personal")).toBe("DataAccessDenied");
    expect(await fixture.collections(writer, "personal")).toBe("DataAccessDenied");

    // Only a browser session can write without a revision.
    const {credential: _credential, ...token} = ben;
    expect(await fixture.set(token, "votes", "ben", {})).toBe("InvalidDocument");
    expect(await fixture.set(token, "votes", "ben", {}, {expectedRevision: 1}))
      .toMatchObject({revision: 3});

    await fixture.execute("UPDATE artifacts SET restricted = 1");
    expect(await fixture.get(ben, "votes", "ben")).toBe("ArtifactNotFound");
    expect(await fixture.set(ben, "votes", "ben", {})).toBe("ArtifactNotFound");
    expect(await fixture.get(ada, "votes", "ben")).toMatchObject({id: "ben"});

    await fixture.execute("UPDATE projects SET archived_at = '2026-12-26T00:00:00.000Z'");
    expect(await fixture.get(ada, "votes", "ben")).toMatchObject({id: "ben"});
    expect(await fixture.set(ada, "board", "late", {})).toBe("ProjectArchived");
    expect(await fixture.delete(ada, "votes", "ben")).toBe("ProjectArchived");
  });
});

describe("artifact runtime document pages and concurrency", () => {
  let fixture: ArtifactDataFixture;

  beforeEach(async () => {
    fixture = await ArtifactDataFixture.start(ada);
    await fixture.declare(ada, declaration);
  });

  afterEach(() => fixture.close());

  test("a list returns every document once in ID order and ends a page before 1 MiB", async () => {
    const ids = ["B", "a", "a-1", "a.1", "b"];
    await Promise.all(ids.map((id) => fixture.set(ada, "board", id, {id})));
    const first = await fixture.list(ben, "board", {limit: 3});
    expect(first).toMatchObject({
      documents: [{id: "B"}, {id: "a"}, {id: "a-1"}],
      nextAfter: "a-1",
    });
    expect(await fixture.list(ben, "board", {after: "a-1", limit: 3}))
      .toMatchObject({documents: [{id: "a.1"}, {id: "b"}], nextAfter: null});
    expect(await fixture.list(ben, "board", {limit: 5})).toMatchObject({nextAfter: null});
    expect(await fixture.list(ben, "board", {after: "b"})).toEqual(noDocuments);
    expect(await fixture.list(ben, "board", {limit: 0})).toBe("InvalidPagination");
    expect(await fixture.list(ben, "board", {limit: 201})).toBe("InvalidPagination");

    // Four documents of 256 KiB fill one page exactly.
    const large = valueOfSize(256 * 1024);
    await Promise.all(["1", "2", "3", "4", "5"].map((id) =>
      fixture.set(ada, "votes", id, large)
    ));
    expect(await fixture.list(ben, "votes")).toMatchObject({
      documents: [{id: "1"}, {id: "2"}, {id: "3"}, {id: "4"}],
      nextAfter: "4",
    });
    expect(await fixture.list(ben, "votes", {after: "4"}))
      .toMatchObject({documents: [{id: "5"}], nextAfter: null});
  });

  test("a document can have 32 nested levels", async () => {
    expect(await fixture.set(ada, "board", "deep", nested(32))).toMatchObject({id: "deep"});
    expect(await fixture.set(ada, "board", "deep", nested(33))).toBe("InvalidDocument");
  });

  test("simultaneous merges into one document all apply, and one expected revision wins once", async () => {
    const names = Array.from({length: 12}, (_, index) => `n${index}`);
    const merged = await Promise.all(names.map((name) =>
      fixture.merge(ben, "board", "tally", {[name]: true})
    ));
    expect(merged.filter((result) => result === "DocumentConflict")).toEqual([]);
    const tally = await readDocument(fixture.get(ada, "board", "tally"));
    expect(Object.keys(tally.value).toSorted()).toEqual(names.toSorted());
    expect(tally.revision).toBe(12);

    const contested = await Promise.all(names.map((name) =>
      fixture.set(ben, "board", "tally", {name}, {expectedRevision: 12})
    ));
    expect(contested.filter((result) => result === "DocumentConflict")).toHaveLength(11);
    expect(await fixture.get(ada, "board", "tally")).toMatchObject({revision: 13});
  });
});
