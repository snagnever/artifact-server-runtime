import {Effect} from "effect";

import {InvalidTextInput, TextNotFound, TextNotUnique} from "../core/errors.js";

/** One exact passage and the text that replaces it. */
export interface TextEdit {
  /** An empty text deletes the passage. */
  readonly newText: string;
  readonly oldText: string;
}

/**
 * Decode bytes that are valid UTF-8, or return null. The byte order mark stays
 * in the text, so an encoder gives back the same bytes.
 */
export function decodeUtf8(bytes: Uint8Array): string | null {
  try {
    return new TextDecoder("utf-8", {fatal: true, ignoreBOM: true}).decode(bytes);
  } catch {
    return null;
  }
}

/**
 * Replace each passage in order. Each edit sees the result of the edits before
 * it. A failure names the index of the edit and never repeats its text.
 */
export const applyTextEdits = Effect.fnUntraced(function*(
  original: string,
  edits: readonly TextEdit[],
): Effect.fn.Return<string, InvalidTextInput | TextNotFound | TextNotUnique> {
  let text = original;
  for (const [index, {newText, oldText}] of edits.entries()) {
    if (oldText.length === 0) {
      return yield* new InvalidTextInput({
        message: `edits[${index}].oldText must not be empty.`,
      });
    }
    // A lone surrogate could match one half of a character in the file.
    if (!oldText.isWellFormed() || !newText.isWellFormed()) {
      return yield* new InvalidTextInput({
        message: `edits[${index}] contains an unpaired surrogate.`,
      });
    }
    const {count, first: start} = findPassage(text, oldText);
    if (count === 0) {
      return yield* new TextNotFound({
        message:
          `edits[${index}].oldText does not occur in the file. Copy the passage exactly, with its spaces and line endings. No edit was saved.`,
      });
    }
    if (count > 1) {
      return yield* new TextNotUnique({
        message:
          `edits[${index}].oldText occurs ${count} times in the file. Add more of the text around it. No edit was saved.`,
      });
    }
    text = text.slice(0, start) + newText + text.slice(start + oldText.length);
  }
  if (text === original) {
    return yield* new InvalidTextInput({
      message: "The edits do not change the file.",
    });
  }
  return text;
});

/** The first position of a passage and the number of its occurrences. */
interface PassageMatches {
  readonly count: number;
  readonly first: number;
}

/**
 * Find each occurrence in linear time (Knuth-Morris-Pratt). `indexOf` needs
 * almost a minute for some passages of 512 KiB in a file of 1 MiB. Overlapping
 * occurrences count too, because each one is a possible target.
 */
function findPassage(text: string, passage: string): PassageMatches {
  const borders = passageBorders(passage);
  let count = 0;
  let first = -1;
  let matched = 0;
  for (let index = 0; index < text.length; index += 1) {
    const unit = text.charCodeAt(index);
    while (matched > 0 && unit !== passage.charCodeAt(matched)) {
      matched = borders[matched - 1] ?? 0;
    }
    if (unit === passage.charCodeAt(matched)) matched += 1;
    if (matched === passage.length) {
      if (count === 0) first = index + 1 - passage.length;
      count += 1;
      matched = borders[matched - 1] ?? 0;
    }
  }
  return {count, first};
}

/** For each prefix, the length of its longest proper prefix that also ends it. */
function passageBorders(passage: string): Uint32Array {
  const borders = new Uint32Array(passage.length);
  let matched = 0;
  for (let index = 1; index < passage.length; index += 1) {
    const unit = passage.charCodeAt(index);
    while (matched > 0 && unit !== passage.charCodeAt(matched)) {
      matched = borders[matched - 1] ?? 0;
    }
    if (unit === passage.charCodeAt(matched)) matched += 1;
    borders[index] = matched;
  }
  return borders;
}
