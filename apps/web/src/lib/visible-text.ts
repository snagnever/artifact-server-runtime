import {replaceHiddenText} from "../../../../src/core/hidden-text.js";

/**
 * Show each character that a person cannot see, or that changes the direction
 * of the text, as its code. The person then reads all of the text.
 */
export function visibleText(text: string): string {
  return replaceHiddenText(
    text,
    (character) => `\\u{${(character.codePointAt(0) ?? 0).toString(16)}}`,
  );
}
