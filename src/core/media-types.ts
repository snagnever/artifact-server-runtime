/** Source code that a browser shows as text and an agent can read and edit. */
const sourceTextMediaType = "text/plain; charset=utf-8";

/** One JSON value on each line, as in `.jsonl` and `.ndjson` files. */
const jsonLinesMediaType = "application/x-ndjson; charset=utf-8";

const mediaTypesByExtension = new Map<string, string>([
  [".aac", "audio/aac"],
  [".avif", "image/avif"],
  [".avi", "video/x-msvideo"],
  [".bin", "application/octet-stream"],
  [".bmp", "image/bmp"],
  [".cjs", "text/javascript; charset=utf-8"],
  [".css", "text/css; charset=utf-8"],
  [".csv", "text/csv; charset=utf-8"],
  [".cts", sourceTextMediaType],
  [".geojson", "application/geo+json; charset=utf-8"],
  [".gif", "image/gif"],
  [".gz", "application/gzip"],
  [".htm", "text/html; charset=utf-8"],
  [".html", "text/html; charset=utf-8"],
  [".ico", "image/x-icon"],
  [".jpeg", "image/jpeg"],
  [".jpg", "image/jpeg"],
  [".js", "text/javascript; charset=utf-8"],
  [".json", "application/json; charset=utf-8"],
  [".jsonl", jsonLinesMediaType],
  [".jsx", sourceTextMediaType],
  [".log", sourceTextMediaType],
  [".m4a", "audio/mp4"],
  [".markdown", "text/markdown; charset=utf-8"],
  [".md", "text/markdown; charset=utf-8"],
  [".mjs", "text/javascript; charset=utf-8"],
  [".mov", "video/quicktime"],
  [".mp3", "audio/mpeg"],
  [".mp4", "video/mp4"],
  [".mts", sourceTextMediaType],
  [".ndjson", jsonLinesMediaType],
  [".oga", "audio/ogg"],
  [".ogg", "audio/ogg"],
  [".ogv", "video/ogg"],
  [".pdf", "application/pdf"],
  [".png", "image/png"],
  [".py", sourceTextMediaType],
  [".sh", sourceTextMediaType],
  [".sql", sourceTextMediaType],
  [".svg", "image/svg+xml"],
  [".tar", "application/x-tar"],
  [".text", "text/plain; charset=utf-8"],
  [".toml", sourceTextMediaType],
  [".ts", sourceTextMediaType],
  [".tsv", "text/tab-separated-values; charset=utf-8"],
  [".tsx", sourceTextMediaType],
  [".txt", "text/plain; charset=utf-8"],
  [".wasm", "application/wasm"],
  [".wav", "audio/wav"],
  [".webm", "video/webm"],
  [".webp", "image/webp"],
  [".xml", "application/xml; charset=utf-8"],
  [".yaml", sourceTextMediaType],
  [".yml", sourceTextMediaType],
  [".zip", "application/zip"],
]);

const textApplicationMediaTypes = new Set([
  "application/javascript",
  "application/json",
  "application/jsonl",
  "application/x-ndjson",
  "application/x-yaml",
  "application/xhtml+xml",
  "application/xml",
  "application/yaml",
  "image/svg+xml",
]);

/** Infer a deterministic browser media type from one file name. */
export function mediaTypeForPath(filePath: string): string {
  return knownMediaTypeForPath(filePath) ?? "application/octet-stream";
}

/** The media type of a known file extension, or null for any other name. */
export function knownMediaTypeForPath(filePath: string): string | null {
  // Browser code also uses this module, so it has no import from Node.js.
  const extension = /[^/\\](\.[^./\\]+)$/u.exec(filePath)?.[1] ?? "";
  return mediaTypesByExtension.get(extension.toLowerCase()) ?? null;
}

/** Whether a file with this media type can be compared and edited as text. */
export function isTextMediaType(mediaType: string): boolean {
  const essence = mediaTypeEssence(mediaType);
  return essence.startsWith("text/") || essence.endsWith("+json") ||
    textApplicationMediaTypes.has(essence);
}

/** The lowercase `type/subtype` of a media type, without its parameters. */
export function mediaTypeEssence(mediaType: string): string {
  return mediaType.split(";", 1)[0]?.trim().toLowerCase() ?? "";
}
