/** How Review shows a data file: as a table, or as its original text. */
export type DataFileKind = "table" | "text";

const kindsByMediaType = new Map<string, DataFileKind>([
  ["application/json", "text"],
  ["application/jsonl", "text"],
  ["application/x-ndjson", "text"],
  ["text/csv", "table"],
  ["text/tab-separated-values", "table"],
]);

/**
 * The presentation of a declared media type without parameters, or null for a
 * file that is not a data file. The name of the file has no effect.
 */
export function dataFileKind(mediaType: string): DataFileKind | null {
  return kindsByMediaType.get(mediaType) ?? (mediaType.endsWith("+json") ? "text" : null);
}
