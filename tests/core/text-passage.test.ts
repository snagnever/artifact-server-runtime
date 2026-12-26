import {describe, expect, test} from "vitest";

import {findPassage, type PassageMatches} from "../../src/core/text-passage.js";

describe("text passage", () => {
  test("finds the same occurrences as a search at each position", () => {
    const texts = words(9);
    const passages = words(4);
    const different = texts.flatMap((text) =>
      passages
        .filter((passage) => {
          const {count, first} = findPassage(text, passage);
          const expected = searchEachPosition(text, passage);
          return count !== expected.count || first !== expected.first;
        })
        .map((passage) => ({passage, text}))
    );
    expect(texts.length * passages.length).toBe(1022 * 30);
    expect(different).toEqual([]);
  });

  test("counts occurrences that overlap, and finds no empty passage", () => {
    expect(findPassage("aaa", "aa")).toEqual({count: 2, first: 0});
    expect(findPassage("aaa", "")).toEqual({count: 0, first: -1});
    expect(findPassage("a", "aa")).toEqual({count: 0, first: -1});
  });

  test("a long passage with a repeated part does not need quadratic time", () => {
    const half = "a".repeat(250_000);
    const start = performance.now();
    expect(findPassage("a".repeat(1_000_000), `${half}b${half}`))
      .toEqual({count: 0, first: -1});
    // A quadratic search of these texts needs more than ten seconds.
    expect(performance.now() - start).toBeLessThan(2000);
  });
});

/** Each text of 1 to `maximumLength` characters from the alphabet a and b. */
function words(maximumLength: number): readonly string[] {
  const lengths = Array.from({length: maximumLength}, (_, index) => index + 1);
  return lengths.flatMap((length) =>
    Array.from({length: 2 ** length}, (_, bits) =>
      bits.toString(2).padStart(length, "0").replaceAll("0", "a").replaceAll("1", "b"))
  );
}

function searchEachPosition(text: string, passage: string): PassageMatches {
  const positions = Array.from({length: text.length}, (_, index) => index)
    .filter((index) => text.startsWith(passage, index));
  return {count: positions.length, first: positions[0] ?? -1};
}
