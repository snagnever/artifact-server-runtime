import {describe, expect, test} from "vitest";

import {diffLines} from "../../apps/web/src/lib/line-diff.js";

const read = (before: string, after: string) =>
  diffLines(before, after).map(({kind, lines}) => `${kind}: ${lines.join("|")}`);

const lines = (prefix: string) =>
  Array.from({length: 1_200}, (_, index) => `${prefix}${index}`).join("\n");

describe("the comparison of two texts line by line", () => {
  test("equal texts have only equal lines, and an empty text has no line", () => {
    expect(read("a\nb", "a\nb")).toEqual(["same: a|b"]);
    expect(read("", "")).toEqual([]);
    expect(read("", "a\n")).toEqual(["added: a|"]);
    expect(read("a", "")).toEqual(["removed: a"]);
  });

  test("a change keeps the common lines around it and between two changes", () => {
    expect(read("a\nb\nc\nd\ne", "a\nB\nc\nd\nD\ne"))
      .toEqual(["same: a", "removed: b", "added: B", "same: c|d", "added: D", "same: e"]);
    expect(read("a\na\na", "a\na")).toEqual(["same: a|a", "removed: a"]);
  });

  test("a change of many lines shows the old part and then the new part", () => {
    expect(diffLines(`x\n${lines("a")}\ny`, `x\n${lines("b")}\ny`)
      .map((block) => [block.kind, block.lines.length]))
      .toEqual([["same", 1], ["removed", 1_200], ["added", 1_200], ["same", 1]]);
  });
});
