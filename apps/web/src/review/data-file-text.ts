/** The text of a data file, with the character encoding that gave it. */
export interface DataFileText {
  readonly encoding: "UTF-16" | "UTF-8" | "Windows-1252";
  readonly text: string;
}

/** A table of delimited text, with only the part that Review shows. */
export interface DelimitedTable {
  /** The number of columns of the widest record, also above the shown ones. */
  readonly columnCount: number;
  readonly header: readonly string[];
  /** The number of records after the header, also above the shown ones. */
  readonly rowCount: number;
  readonly rows: readonly (readonly string[])[];
}

/** The largest parts of a table that Review shows. */
export interface TableLimits {
  readonly cells: number;
  readonly columns: number;
  readonly rows: number;
}

/** The size of a table that a browser lays out without a long pause. */
export const shownTableLimits: TableLimits = {cells: 20_000, columns: 100, rows: 1_000};

/**
 * Decode the bytes of a data file, or return null for bytes that are not text.
 * Excel writes Windows-1252 and UTF-16 files, so text that is not UTF-8 has a
 * second reading. `complete` is false for the first part of a longer file,
 * whose last character can be incomplete.
 */
export function decodeDataFile(bytes: Uint8Array, complete: boolean): DataFileText | null {
  const [first, second] = bytes;
  const byteOrder = first === 0xff && second === 0xfe
    ? "utf-16le"
    : first === 0xfe && second === 0xff ? "utf-16be" : null;
  const decoded: DataFileText = byteOrder === null
    ? decodeWithoutByteOrder(bytes, complete)
    : {
      encoding: "UTF-16",
      text: new TextDecoder(byteOrder).decode(bytes, {stream: !complete}),
    };
  return decoded.text.includes("\0") ? null : decoded;
}

function decodeWithoutByteOrder(bytes: Uint8Array, complete: boolean): DataFileText {
  try {
    return {
      encoding: "UTF-8",
      text: new TextDecoder("utf-8", {fatal: true}).decode(bytes, {stream: !complete}),
    };
  } catch {
    return {encoding: "Windows-1252", text: new TextDecoder("windows-1252").decode(bytes)};
  }
}

/**
 * The delimiter of a CSV text: the candidate that its first record has most
 * often outside quotation marks. Excel uses a semicolon where the comma is the
 * decimal mark, for example in Brazil.
 */
export function csvDelimiter(text: string): string {
  const counts = new Map([[",", 0], [";", 0], ["\t", 0], ["|", 0]]);
  let quoted = false;
  for (const character of text) {
    if (character === '"') quoted = !quoted;
    else if (!quoted && (character === "\n" || character === "\r")) break;
    else if (!quoted) {
      const count = counts.get(character);
      if (count !== undefined) counts.set(character, count + 1);
    }
  }
  let delimiter = ",";
  for (const [candidate, count] of counts) {
    if (count > (counts.get(delimiter) ?? 0)) delimiter = candidate;
  }
  return delimiter;
}

/**
 * Read delimited text as RFC 4180 describes it. A field in quotation marks can
 * contain the delimiter, a line break, and a doubled quotation mark. Empty
 * lines are not records. With `complete` false, the last record can be cut, so
 * the table does not have it.
 */
export function readDelimitedTable(
  text: string,
  delimiter: string,
  complete: boolean,
  limits: TableLimits,
): DelimitedTable {
  const shown: (readonly string[])[] = [];
  let columnCount = 0;
  let records = 0;
  let position = 0;
  while (position < text.length) {
    const record = readRecord(text, position, delimiter, limits.columns);
    position = record.end;
    if (position >= text.length && !complete && records > 0) break;
    if (record.columnCount === 1 && record.fields[0] === "") continue;
    records += 1;
    columnCount = Math.max(columnCount, record.columnCount);
    if (shown.length <= limits.rows) shown.push(record.fields);
  }
  const [header = [], ...rows] = shown;
  const columns = Math.max(1, Math.min(columnCount, limits.columns));
  return {
    columnCount,
    header,
    rowCount: Math.max(0, records - 1),
    rows: rows.slice(0, Math.max(1, Math.floor(limits.cells / columns))),
  };
}

interface DelimitedRecord {
  /** The number of fields, also above the ones that `fields` has. */
  readonly columnCount: number;
  /** Where the next record starts. */
  readonly end: number;
  readonly fields: readonly string[];
}

function readRecord(
  text: string,
  start: number,
  delimiter: string,
  maximumFields: number,
): DelimitedRecord {
  const fields: string[] = [];
  let columnCount = 0;
  let position = start;
  for (;;) {
    let value = "";
    if (text[position] === '"') {
      const quoted = readQuoted(text, position + 1);
      value = quoted.value;
      position = quoted.end;
    }
    const plainStart = position;
    while (position < text.length && !endsField(text[position], delimiter)) position += 1;
    columnCount += 1;
    if (fields.length < maximumFields) fields.push(value + text.slice(plainStart, position));
    if (text[position] !== delimiter) break;
    position += 1;
  }
  if (text[position] === "\r" && text[position + 1] === "\n") position += 1;
  return {columnCount, end: position + 1, fields};
}

function endsField(character: string | undefined, delimiter: string): boolean {
  return character === delimiter || character === "\n" || character === "\r";
}

interface QuotedField {
  /** The position after the last quotation mark. */
  readonly end: number;
  readonly value: string;
}

/** Read a field from the character after its first quotation mark. */
function readQuoted(text: string, start: number): QuotedField {
  let value = "";
  let position = start;
  for (;;) {
    const mark = text.indexOf('"', position);
    if (mark === -1) return {end: text.length, value: value + text.slice(position)};
    value += text.slice(position, mark);
    if (text[mark + 1] !== '"') return {end: mark + 1, value};
    value += '"';
    position = mark + 2;
  }
}
