import {describe, expect, test} from "vitest";

import type {PageDocument} from "../../apps/web/src/page-runtime/protocol.js";
import {
  draftFields,
  type FieldDraft,
  readDraft,
  recordsAsCsv,
  recordsAsJson,
} from "../../apps/web/src/review/stored-records.js";

const record = (id: string, value: PageDocument["value"]): PageDocument => ({
  author: `vis_${id}`, collection: "notes", createdAt: "2026-12-27T10:00:00.000Z", id,
  revision: 1, updatedAt: "2026-12-27T11:00:00.000Z", value,
});

const edit = (drafts: readonly FieldDraft[], texts: Readonly<Record<string, string>>) =>
  readDraft(drafts.map((draft) => ({...draft, text: texts[draft.field] ?? draft.text})));

describe("the records that a manager downloads and changes", () => {
  test("a CSV file has each field of each record, and a text cannot start a formula", () => {
    const csv = recordsAsCsv([
      record("a", {name: 'Ana "A", Lima', total: -3}),
      record("b", {name: "=HYPERLINK(1)", tags: ["x", "y"]}),
    ], new Map([["vis_a", "Ana"]]));
    expect(csv.split("\r\n")).toEqual([
      "\uFEFFname,total,tags,Record ID,Author ID,Author name,Created,Changed",
      '"Ana ""A"", Lima",-3,,a,vis_a,Ana,2026-12-27T10:00:00.000Z,2026-12-27T11:00:00.000Z',
      `'=HYPERLINK(1),,"[""x"",""y""]",b,vis_b,,2026-12-27T10:00:00.000Z,2026-12-27T11:00:00.000Z`,
      "",
    ]);
  });

  test("a JSON file has the exact values", () => {
    const value = {done: false, name: "=1+1", nested: {total: 1.5}};
    expect(JSON.parse(recordsAsJson([record("a", value)]))).toEqual([{
      author: "vis_a", createdAt: "2026-12-27T10:00:00.000Z", id: "a",
      updatedAt: "2026-12-27T11:00:00.000Z", value,
    }]);
  });

  test("a change keeps the type of each field and names only the changed fields", () => {
    const drafts = draftFields({code: "7", done: false, tags: ["x"], total: 7});
    expect(edit(drafts, {})).toMatchObject({changes: []});
    expect(edit(drafts, {code: "8", done: "true", tags: '["x", "y"]', total: "8"})).toEqual({
      changes: [
        {field: "code", from: "7", to: "8"},
        {field: "done", from: false, to: true},
        {field: "tags", from: ["x"], to: ["x", "y"]},
        {field: "total", from: 7, to: 8},
      ],
      value: {code: "8", done: true, tags: ["x", "y"], total: 8},
    });
  });

  test("a wrong number or wrong JSON changes nothing and names its field", () => {
    const drafts = draftFields({tags: ["x"], total: 7});
    expect(edit(drafts, {tags: "[", total: ""})).toEqual({wrongFields: ["tags", "total"]});
    expect(edit(drafts, {total: "1e999"})).toEqual({wrongFields: ["total"]});
  });
});
