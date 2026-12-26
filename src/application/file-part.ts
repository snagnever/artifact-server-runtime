import {Effect} from "effect";

import {InvalidFileInput} from "../core/errors.js";
import type {BlobByteRange} from "../core/ports.js";
import {maximumFilePartBytes} from "../core/publishing-limits.js";
import {decodeUtf8} from "./text-edits.js";

/** The most bytes of one UTF-8 character after its first byte. */
const maximumContinuationBytes = 3;

/** One part of a stored file, as an agent reads it. */
export interface EncodedFilePart {
  readonly content: string;
  readonly encoding: "base64" | "utf8";
  /** The offset of the next part, or null at the end of the file. */
  readonly nextOffset: number | null;
  readonly offset: number;
}

/** Selects one part of a stored file. */
export interface FilePartRequest {
  readonly maximumBytes: number;
  readonly offset: number;
}

/** Refuse a part that is larger than one answer can be. */
export function requirePartSize(
  maximumBytes: number,
): Effect.Effect<void, InvalidFileInput> {
  return Number.isSafeInteger(maximumBytes) &&
      maximumBytes >= 1 && maximumBytes <= maximumFilePartBytes
    ? Effect.void
    : Effect.fail(new InvalidFileInput({
      message: `maximumBytes must be 1 to ${maximumFilePartBytes}.`,
    }));
}

/** Read one part of a file. A part of a text file ends between two characters. */
export const readFilePart = Effect.fn("readFilePart")(function*<Failure>(
  {size}: {readonly size: number},
  {maximumBytes, offset}: FilePartRequest,
  isText: boolean,
  readRange: (range: BlobByteRange) => Effect.Effect<Uint8Array, Failure>,
): Effect.fn.Return<EncodedFilePart, Failure | InvalidFileInput> {
  if (!Number.isSafeInteger(offset) || offset < 0 || offset > size) {
    return yield* new InvalidFileInput({
      message: `offset must be 0 to ${size}, which is the size of the file.`,
    });
  }
  const end = Math.min(size, offset + maximumBytes + maximumContinuationBytes);
  const bytes = end === offset
    ? new Uint8Array()
    : yield* readRange({endInclusive: end - 1, start: offset});
  const {byteLength, content, encoding} = filePart(bytes, maximumBytes, isText);
  const next = offset + byteLength;
  return {content, encoding, nextOffset: next === size ? null : next, offset};
});

/** The content of one part and the number of file bytes that it covers. */
interface EncodedPart {
  readonly byteLength: number;
  readonly content: string;
  readonly encoding: EncodedFilePart["encoding"];
}

/**
 * Encode one part. `bytes` can have a few bytes more than the maximum, so that
 * a part of a text file ends between two characters. A part always has at
 * least one character, also if that character is longer than the maximum.
 */
function filePart(
  bytes: Uint8Array,
  maximumBytes: number,
  isText: boolean,
): EncodedPart {
  if (isText) {
    const part = bytes.subarray(0, characterBoundary(bytes, maximumBytes));
    const content = decodeUtf8(part);
    if (content !== null) {
      return {byteLength: part.byteLength, content, encoding: "utf8"};
    }
  }
  const part = bytes.subarray(0, maximumBytes);
  return {
    byteLength: part.byteLength,
    content: Buffer.from(part).toString("base64"),
    encoding: "base64",
  };
}

function characterBoundary(bytes: Uint8Array, maximum: number): number {
  if (bytes.byteLength <= maximum) return bytes.byteLength;
  let end = maximum;
  while (end > 0 && isContinuationByte(bytes[end])) end -= 1;
  if (end > 0) return end;
  end = maximum;
  while (end < bytes.byteLength && isContinuationByte(bytes[end])) end += 1;
  return end;
}

function isContinuationByte(byte: number | undefined): boolean {
  return byte !== undefined && (byte & 0b1100_0000) === 0b1000_0000;
}
