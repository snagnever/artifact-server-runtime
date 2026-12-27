import {describe, expect, it} from "vitest";

import {
  csvDelimiter,
  decodeDataFile,
  readDelimitedTable,
  shownTableLimits,
} from "../../apps/web/src/review/data-file-text.js";

const read = (text: string, delimiter = csvDelimiter(text), complete = true) =>
  readDelimitedTable(text, delimiter, complete, shownTableLimits);

describe("text of a data file", () => {
  it("reads quoted delimiters, line breaks, and quotation marks as one value", () => {
    expect(read('name,note\r\n"Silva, Ana","says ""hi""\nand leaves"\r\n\r\nBruno,\r\n')).toEqual({
      columnCount: 2,
      header: ["name", "note"],
      rowCount: 2,
      rows: [["Silva, Ana", 'says "hi"\nand leaves'], ["Bruno", ""]],
    });
  });

  it("finds the semicolon that Excel uses with a decimal comma", () => {
    expect(csvDelimiter('"city, state";price\nSP;1,5\n')).toBe(";");
    expect(read("city;price\nSão Paulo;1,5\n").rows).toEqual([["São Paulo", "1,5"]]);
    expect(csvDelimiter("one column\nvalue\n")).toBe(",");
  });

  it("keeps rows with different lengths and an open quotation mark readable", () => {
    expect(read("a,b\n1\n1,2,3\n")).toMatchObject({columnCount: 3, rows: [["1"], ["1", "2", "3"]]});
    expect(read('a,b\n1,"open\n2,3').rows).toEqual([["1", "open\n2,3"]]);
    expect(read("")).toEqual({columnCount: 0, header: [], rowCount: 0, rows: []});
  });

  it("leaves out the cut record at the end of a part and counts the hidden rows", () => {
    expect(read("a,b\n1,2\n3,", ",", false)).toMatchObject({rowCount: 1, rows: [["1", "2"]]});
    const long = read(`a\n${"1\n".repeat(5_000)}`);
    expect(long.rowCount).toBe(5_000);
    expect(long.rows).toHaveLength(shownTableLimits.rows);
    const wide = read(`${"a,".repeat(500)}a\n${`${"1,".repeat(500)}1\n`.repeat(900)}`);
    expect(wide).toMatchObject({columnCount: 501, rowCount: 900});
    expect(wide.header).toHaveLength(shownTableLimits.columns);
    expect(wide.rows).toHaveLength(shownTableLimits.cells / shownTableLimits.columns);
  });

  it("decodes UTF-8, UTF-16, and Windows-1252, and refuses binary data", () => {
    const utf8 = new TextEncoder().encode("São");
    expect(decodeDataFile(utf8, true)).toEqual({encoding: "UTF-8", text: "São"});
    // The last character of a part can be cut.
    expect(decodeDataFile(utf8.subarray(0, 2), false)).toEqual({encoding: "UTF-8", text: "S"});
    expect(decodeDataFile(Uint8Array.of(0xff, 0xfe, 0x53, 0, 0xe3, 0), true))
      .toEqual({encoding: "UTF-16", text: "Sã"});
    expect(decodeDataFile(Uint8Array.of(0x53, 0xe3, 0x6f), true))
      .toEqual({encoding: "Windows-1252", text: "São"});
    expect(decodeDataFile(Uint8Array.of(0x50, 0x4b, 0, 0), true)).toBeNull();
  });
});
