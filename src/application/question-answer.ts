import {z} from "zod";

import {maximumQuestionBytes} from "../core/page-questions.js";

/*
 * The form that a page can require for an answer. The page test in the browser
 * uses the same rules, so this file must not import a module of the server.
 */

type JsonValue = z.infer<ReturnType<typeof z.json>>;
interface SchemaObject {
  readonly [name: string]: JsonValue;
}

/** The answer, or the reason that the agent gets. */
export type AnswerCheck =
  | {readonly problem: string}
  | {readonly value: JsonValue};

/**
 * These keywords can make the check of a short answer very slow. The page
 * writes the schema, so the server does not accept them.
 */
const refusedKeywords = new Set([
  "$dynamicRef",
  "$recursiveRef",
  "$ref",
  "pattern",
  "patternProperties",
]);

/** Keywords whose members have names that the author selects. */
const namedSchemas = new Set(["$defs", "definitions", "properties"]);

const maximumReportedProblems = 5;
const maximumProblemCharacters = 1_000;

/** Find the reason why the server does not accept a schema. Null accepts it. */
export function findSchemaProblem(schemaText: string): string | null {
  if (new TextEncoder().encode(schemaText).byteLength > maximumQuestionBytes) {
    return `The schema of an answer can have at most ${maximumQuestionBytes} bytes.`;
  }
  try {
    const schema = parseSchema(schemaText);
    const keyword = findRefusedKeyword(schema);
    if (keyword !== null) {
      return `The schema of an answer cannot use the keyword ${keyword}.`;
    }
    z.fromJSONSchema(schema);
    return null;
  } catch {
    return "The schema of an answer must be a JSON Schema object that this server supports.";
  }
}

/** Check an answer against the schema of its question. */
export function checkAnswer(schemaText: string | null, text: string): AnswerCheck {
  if (schemaText === null) return {value: null};
  let candidate: JsonValue;
  try {
    candidate = z.json().parse(JSON.parse(text));
  } catch {
    return {problem: "The answer must be only JSON, without other text and without a code block."};
  }
  const result = z.fromJSONSchema(parseSchema(schemaText)).safeParse(candidate);
  if (result.success) return {value: candidate};
  const problems = result.error.issues.slice(0, maximumReportedProblems).map(
    ({message, path}) =>
      path.length === 0 ? message : `${path.map(String).join(".")}: ${message}`,
  );
  return {
    problem: `The answer does not match the schema of the question. ${problems.join("; ")}`
      .slice(0, maximumProblemCharacters),
  };
}

function parseSchema(schemaText: string): SchemaObject {
  return z.record(z.string(), z.json()).parse(JSON.parse(schemaText));
}

function findRefusedKeyword(value: JsonValue | SchemaObject): string | null {
  if (Array.isArray(value)) return firstKeyword(value);
  if (value === null || !isRecord(value)) return null;
  for (const [name, member] of Object.entries(value)) {
    if (refusedKeywords.has(name)) return name;
    // A value to compare with is not a schema.
    if (name === "const" || name === "default" || name === "enum" || name === "examples") continue;
    const keyword = namedSchemas.has(name) && isRecord(member)
      ? firstKeyword(Object.values(member))
      : findRefusedKeyword(member);
    if (keyword !== null) return keyword;
  }
  return null;
}

function firstKeyword(values: readonly JsonValue[]): string | null {
  for (const value of values) {
    const keyword = findRefusedKeyword(value);
    if (keyword !== null) return keyword;
  }
  return null;
}

function isRecord(value: JsonValue): value is {[name: string]: JsonValue} {
  return value instanceof Object && !Array.isArray(value);
}
