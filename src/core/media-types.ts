import path from "node:path";

/** Source code that a browser shows as text and an agent can read and edit. */
const sourceTextMediaType = "text/plain; charset=utf-8";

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
  [".gif", "image/gif"],
  [".gz", "application/gzip"],
  [".htm", "text/html; charset=utf-8"],
  [".html", "text/html; charset=utf-8"],
  [".ico", "image/x-icon"],
  [".jpeg", "image/jpeg"],
  [".jpg", "image/jpeg"],
  [".js", "text/javascript; charset=utf-8"],
  [".json", "application/json; charset=utf-8"],
  [".jsx", sourceTextMediaType],
  [".m4a", "audio/mp4"],
  [".md", "text/markdown; charset=utf-8"],
  [".mjs", "text/javascript; charset=utf-8"],
  [".mov", "video/quicktime"],
  [".mp3", "audio/mpeg"],
  [".mp4", "video/mp4"],
  [".mts", sourceTextMediaType],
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
  "application/xhtml+xml",
  "application/xml",
  "image/svg+xml",
]);

/** Infer a deterministic browser media type from one file name. */
export function mediaTypeForPath(filePath: string): string {
  return knownMediaTypeForPath(filePath) ?? "application/octet-stream";
}

/** The media type of a known file extension, or null for any other name. */
export function knownMediaTypeForPath(filePath: string): string | null {
  return mediaTypesByExtension.get(path.extname(filePath).toLowerCase()) ?? null;
}

/** Whether a file with this media type can be compared and edited as text. */
export function isTextMediaType(mediaType: string): boolean {
  const essence = mediaType.split(";", 1)[0]?.trim().toLowerCase() ?? "";
  return essence.startsWith("text/") || textApplicationMediaTypes.has(essence);
}
