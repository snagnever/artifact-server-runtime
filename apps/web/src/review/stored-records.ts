import {z} from "zod";

import {t} from "../language/language.ts";
import {csvFile, csvText} from "../lib/csv-file.ts";
import {visibleText} from "../lib/visible-text.ts";
import type {DocumentValue, JsonValue, PageDocument} from "../page-runtime/protocol.ts";

/** The most fields that the table shows as columns. The files have each field. */
export const maximumColumns = 20;

/** List the fields of the records, in the order of their first use. */
export function recordFields(records: readonly Pick<PageDocument, "value">[]): string[] {
  return [...new Set(records.flatMap(({value}) => Object.keys(value)))];
}

/** Read one field of a record, or undefined if the record does not have it. */
export function recordField(value: DocumentValue, field: string): JsonValue | undefined {
  return Object.hasOwn(value, field) ? value[field] : undefined;
}

const textSchema = z.string();
const numberSchema = z.number();
const choiceSchema = z.boolean();

/** Whether a stored value is a text, and not a number or a choice. */
export function isText(value: JsonValue | undefined): boolean {
  return textSchema.safeParse(value).success;
}

/** Write a stored value as a text. */
function valueText(value: JsonValue | undefined): string {
  if (value === undefined || value === null) return "";
  const text = textSchema.safeParse(value);
  return text.success ? text.data : JSON.stringify(value);
}

/** Show a stored value in a table. A choice has the words of its field editor. */
export function shownText(value: JsonValue | undefined): string {
  const choice = choiceSchema.safeParse(value);
  if (choice.success) return choice.data ? t("Yes") : t("No");
  return visibleText(valueText(value));
}

/** Give the same label to each record of one person without a known name. */
export function numberAuthors(
  records: readonly PageDocument[],
): ReadonlyMap<string, number> {
  const numbers = new Map<string, number>();
  for (const {author} of records) {
    if (!numbers.has(author)) numbers.set(author, numbers.size + 1);
  }
  return numbers;
}

function csvValue(value: JsonValue | undefined): string {
  const text = valueText(value);
  return numberSchema.safeParse(value).success ? text : csvText(text);
}

/** Write the records as a table that a spreadsheet opens. */
export function recordsAsCsv(
  records: readonly PageDocument[],
  names: ReadonlyMap<string, string>,
): string {
  const fields = recordFields(records);
  const rows = [
    [...fields, t("Record ID"), t("Author ID"), t("Author name"), t("Created"), t("Changed")],
    ...records.map(({author, createdAt, id, updatedAt, value}) => [
      ...fields.map((field) => recordField(value, field)),
      id, author, names.get(author), createdAt, updatedAt,
    ]),
  ];
  return csvFile(rows.map((row) => row.map(csvValue)));
}

/** Write the records with their exact values. */
export function recordsAsJson(records: readonly PageDocument[]): string {
  return `${JSON.stringify(
    records.map(({author, createdAt, id, updatedAt, value}) => ({
      id, author, createdAt, updatedAt, value,
    })),
    null,
    2,
  )}\n`;
}

/** One field of a record while a person changes it. */
export interface FieldDraft {
  readonly field: string;
  readonly kind: "choice" | "json" | "number" | "text";
  readonly stored: JsonValue;
  readonly text: string;
}

/** Start the change of a record. Each field keeps the type of its value. */
export function draftFields(value: DocumentValue): FieldDraft[] {
  return Object.entries(value).map(([field, stored]) => {
    const text = textSchema.safeParse(stored);
    if (text.success) return {field, kind: "text", stored, text: text.data};
    if (numberSchema.safeParse(stored).success) {
      return {field, kind: "number", stored, text: JSON.stringify(stored)};
    }
    if (choiceSchema.safeParse(stored).success) {
      return {field, kind: "choice", stored, text: JSON.stringify(stored)};
    }
    return {field, kind: "json", stored, text: JSON.stringify(stored, null, 2)};
  });
}

/** Give one field a new text. */
export function changeDraft(
  drafts: readonly FieldDraft[],
  field: string,
  text: string,
): FieldDraft[] {
  return drafts.map((draft) =>
    draft.field === field
      ? {field, kind: draft.kind, stored: draft.stored, text}
      : draft);
}

/** One field that a person changed, with its new value. */
export interface FieldChange {
  readonly field: string;
  readonly from: JsonValue;
  readonly to: JsonValue;
}

/** What a person changed, or the fields whose text is not a correct value. */
export type DraftResult =
  | {readonly changes: readonly FieldChange[]; readonly value: DocumentValue}
  | {readonly wrongFields: readonly string[]};

/** Read the changed fields. A field without a change keeps its exact value. */
export function readDraft(drafts: readonly FieldDraft[]): DraftResult {
  const wrongFields: string[] = [];
  const changes: FieldChange[] = [];
  const entries = drafts.map((draft): readonly [string, JsonValue] => {
    const {field, stored} = draft;
    const read = readField(draft);
    if (read === undefined) {
      wrongFields.push(field);
      return [field, stored];
    }
    if (JSON.stringify(read) === JSON.stringify(stored)) return [field, stored];
    changes.push({field, from: stored, to: read});
    return [field, read];
  });
  return wrongFields.length > 0
    ? {wrongFields}
    : {changes, value: Object.fromEntries(entries)};
}

function readField({kind, text}: FieldDraft): JsonValue | undefined {
  if (kind === "text") return text;
  if (kind === "choice") return text === "true";
  if (kind === "number") {
    const number = Number(text);
    return text.trim() === "" || !Number.isFinite(number) ? undefined : number;
  }
  try {
    const value: JsonValue = JSON.parse(text);
    return value;
  } catch {
    return undefined;
  }
}
