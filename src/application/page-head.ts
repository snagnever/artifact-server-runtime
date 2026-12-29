import {Effect} from "effect";

import {type ArtifactIcon, artifactIconNamed} from "../core/artifact-icon.js";
import type {BlobStorageFailure} from "../core/errors.js";
import type {CanonicalManifest, ManifestEntry} from "../core/model.js";
import type {BlobByteRange} from "../core/ports.js";

/** The largest number of characters in the description of a page. */
export const maximumPageDescriptionCharacters = 300;

/** The head of a page is at its start, so the server reads only this part. */
const headBytes = 65_536;

/** Reads one part of a file in the immutable blob store. */
export type StoredRangeReader = (
  entry: Pick<ManifestEntry, "sha256" | "size">,
  range: BlobByteRange,
) => Effect.Effect<Uint8Array, BlobStorageFailure>;

/** Parts that can contain the text of a tag without the tag. */
const textParts = /<!--[\s\S]*?(?:-->|$)|<(script|style|title|template|noscript)\b[\s\S]*?(?:<\/\1\s*>|$)/giu;
// The limits keep the time short for a text with many open tags.
const metaTags = /<meta\b(?:[^>"']|"[^"]{0,2000}"|'[^']{0,2000}'){0,2000}>/giu;
const attributes = /([^\s"'<>/=]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/gu;
const references = /&(?:#(\d{1,7})|#x([\da-f]{1,6})|(amp|apos|gt|lt|nbsp|quot));/giu;
const namedCharacters = new Map([
  ["amp", "&"],
  ["apos", "'"],
  ["gt", ">"],
  ["lt", "<"],
  ["nbsp", " "],
  ["quot", "\""],
]);

/** What the head of a page says about the page. */
export interface PageHead {
  /** `<meta name="description" content="…">` as one line, or null. */
  readonly description: string | null;
  /** `<meta name="artifact-icon" content="…">` with a known name, or null. */
  readonly icon: ArtifactIcon | null;
}

const emptyHead: PageHead = {description: null, icon: null};

/** Read the description and the icon that an HTML text declares. The first element of each name counts. */
export function pageHead(html: string): PageHead {
  const contents = new Map<string, string>();
  for (const [tag] of html.replaceAll(textParts, "").matchAll(metaTags)) {
    const values = new Map([...tag.matchAll(attributes)].map((
      [, name = "", double, single, bare],
    ) => [name.toLowerCase(), double ?? single ?? bare ?? ""]));
    const name = values.get("name")?.trim().toLowerCase();
    if (name !== undefined && !contents.has(name)) contents.set(name, values.get("content") ?? "");
  }
  return {
    description: descriptionLine(contents.get("description") ?? ""),
    icon: artifactIconNamed(contents.get("artifact-icon") ?? ""),
  };
}

function descriptionLine(content: string): string | null {
  const text = decodeCharacters(content)
    .normalize("NFC")
    .replaceAll(/[\s\p{Cc}\p{Cf}]+/gu, " ")
    .trim();
  const characters = Array.from(text);
  if (characters.length === 0) return null;
  return characters.length <= maximumPageDescriptionCharacters
    ? text
    : `${characters.slice(0, maximumPageDescriptionCharacters - 1).join("").trimEnd()}…`;
}

/** Read what the entry file of a stored version declares in its head. */
export const readPageHead = Effect.fn("readPageHead")(
  function*(
    {entries, entryPath}: CanonicalManifest,
    readRange: StoredRangeReader,
  ): Effect.fn.Return<PageHead, BlobStorageFailure> {
    const entry = entries.find(({path}) => path === entryPath);
    if (entry === undefined || entry.size === 0) return emptyHead;
    if (!/^text\/html\b/iu.test(entry.mediaType)) return emptyHead;
    const bytes = yield* readRange(entry, {
      endInclusive: Math.min(entry.size, headBytes) - 1,
      start: 0,
    });
    return pageHead(new TextDecoder().decode(bytes));
  },
);

function decodeCharacters(text: string): string {
  return text.replaceAll(references, (
    reference: string,
    decimal: string | undefined,
    hexadecimal: string | undefined,
    name: string | undefined,
  ) => {
    if (name !== undefined) return namedCharacters.get(name.toLowerCase()) ?? reference;
    const code = decimal === undefined
      ? Number.parseInt(hexadecimal ?? "", 16)
      : Number.parseInt(decimal, 10);
    return code > 0 && code <= 0x10_ff_ff && (code < 0xd8_00 || code > 0xdf_ff)
      ? String.fromCodePoint(code)
      : reference;
  });
}
