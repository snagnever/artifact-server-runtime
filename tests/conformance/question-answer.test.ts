import {describe, expect, test} from "vitest";

import {checkAnswer, findSchemaProblem} from "../../src/application/question-answer.js";

const schema = JSON.stringify({
  additionalProperties: false,
  properties: {
    pattern: {type: "string"},
    score: {maximum: 10, minimum: 0, type: "integer"},
  },
  required: ["score"],
  type: "object",
});

describe("the form of an answer", () => {
  test("RTM-022: an answer with a schema is only JSON that matches it", () => {
    expect(checkAnswer(null, "Any text")).toEqual({value: null});
    expect(checkAnswer(schema, '{"score": 7, "pattern": "a"}'))
      .toEqual({value: {pattern: "a", score: 7}});
    expect(checkAnswer(schema, '```json\n{"score": 7}\n```'))
      .toEqual({problem: expect.stringContaining("only JSON")});
    expect(checkAnswer(schema, '{"score": "high"}'))
      .toEqual({problem: expect.stringContaining("score: ")});
    expect(checkAnswer(schema, '{"score": 7, "extra": true}'))
      .toEqual({problem: expect.stringContaining("extra")});
  });

  test("RTM-022: a schema with a slow keyword, a wrong schema, and a large schema are refused", () => {
    expect(findSchemaProblem(schema)).toBeNull();
    // The names of properties and the values of an enumeration are not keywords.
    expect(findSchemaProblem('{"properties": {"$ref": {"enum": ["pattern", {"pattern": 1}]}}}'))
      .toBeNull();
    for (const keyword of ["$ref", "$dynamicRef", "$recursiveRef", "pattern", "patternProperties"]) {
      const nested = {anyOf: [{items: {[keyword]: keyword === "patternProperties" ? {} : "a"}}]};
      expect(findSchemaProblem(JSON.stringify(nested))).toContain(keyword);
    }
    expect(findSchemaProblem("[]")).toContain("must be a JSON Schema object");
    expect(findSchemaProblem('{"type": "text"}')).toContain("must be a JSON Schema object");
    expect(findSchemaProblem(JSON.stringify({description: "é".repeat(9_000)})))
      .toContain("16384 bytes");
  });
});
