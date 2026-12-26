/** One file that a page or an agent uploaded to an artifact. */
export interface UploadedFile {
  /** The visitor ID of the person or the agent who uploaded the file. */
  readonly author: string;
  readonly createdAt: string;
  readonly id: string;
  readonly mediaType: string;
  readonly name: string;
  readonly sha256: string;
  readonly size: number;
}

/** One stored file with the principal that uploaded it. */
export interface StoredUploadedFile {
  readonly authorPrincipalId: string;
  readonly file: UploadedFile;
}

/** The position of one file in a list, which starts with the newest file. */
export type UploadedFilePosition = Pick<UploadedFile, "createdAt" | "id">;

/** The longest file name, in characters. */
export const maximumFileNameLength = 200;

/** The media type of a file that has no other valid one. */
export const unknownFileMediaType = "application/octet-stream";

/** The media type of the one image format that can contain code. */
export const svgMediaType = "image/svg+xml";

/**
 * Report whether a name can identify a file for a person: it has no path, no
 * control character, and no mark that reverses the direction of text.
 */
export function isFileName(name: string): boolean {
  return name.trim() !== "" &&
    Array.from(name).length <= maximumFileNameLength &&
    !/[/\\\p{Cc}\u200E\u200F\u202A-\u202E\u2066-\u2069]/u.test(name);
}

/** Keep only `type/subtype` of a media type, in lowercase. */
export function fileMediaType(declared: string): string {
  const essence = declared.split(";", 1)[0]?.trim().toLowerCase() ?? "";
  return /^[a-z0-9][a-z0-9!#$&^_.+-]{0,62}\/[a-z0-9][a-z0-9!#$&^_.+-]{0,62}$/u
      .test(essence)
    ? essence
    : unknownFileMediaType;
}

/**
 * The media type that a browser can show, or null for a file that it can only
 * download. An XML format other than SVG can contain a page with a script.
 */
export function browserMediaType(mediaType: string): string | null {
  if (mediaType === "text/plain") return "text/plain; charset=utf-8";
  if (mediaType === "application/pdf" || mediaType === svgMediaType) return mediaType;
  return /^(?:audio|image|video)\//u.test(mediaType) && !mediaType.endsWith("+xml")
    ? mediaType
    : null;
}
