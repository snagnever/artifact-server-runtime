// A spreadsheet runs a text that starts with one of these characters as a
// formula, and another person can have written the text.
const formulaStart = /^[=+\-@\t\r]/u;

/** Add an apostrophe to a text that a spreadsheet can run as a formula. */
export function csvText(text: string): string {
  return formulaStart.test(text) ? `'${text}` : text;
}

function csvCell(text: string): string {
  return /[",\r\n]/u.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

/** Write rows as a table that a spreadsheet opens. */
export function csvFile(rows: readonly (readonly string[])[]): string {
  // Excel reads the file as UTF-8 only with this mark.
  return `\uFEFF${rows.map((row) => `${row.map(csvCell).join(",")}\r\n`).join("")}`;
}
