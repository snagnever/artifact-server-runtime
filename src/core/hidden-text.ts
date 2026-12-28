/*
 * One rule for the characters that a person cannot see. The application shows
 * each of them as its code before a person accepts a text, and the server
 * removes the same ones before an agent gets the text.
 */

const pictograph = String.raw`\p{Extended_Pictographic}(?:[\uFE0E\uFE0F]|\p{Emoji_Modifier})?`;

/** The scripts that join letters, where a joiner changes how a word looks. */
const joinedLetter = `[${
  [
    "Arabic", "Bengali", "Devanagari", "Gujarati", "Gurmukhi", "Kannada", "Malayalam",
    "Oriya", "Sinhala", "Syriac", "Tamil", "Telugu",
  ].map((script) => String.raw`\p{Script=${script}}`).join("")
}]`;

/** Sequences with an invisible character that changes the visible one next to it. */
const visibleSequences = [
  // The flags of England, Scotland, and Wales are the only ones with tag characters.
  String.raw`\u{1F3F4}\u{E0067}\u{E0062}(?:\u{E0065}\u{E006E}\u{E0067}|\u{E0073}\u{E0063}\u{E0074}|\u{E0077}\u{E006C}\u{E0073})\u{E007F}`,
  String.raw`${pictograph}(?:\u200D${pictograph})*`,
  String.raw`[0-9#*]\uFE0F\u20E3`,
  String.raw`${joinedLetter}[\u200C\u200D](?=${joinedLetter})`,
].join("|");

/** Unicode names the invisible characters. A tab and the ends of lines stay. */
const hiddenCharacter =
  String.raw`\p{Default_Ignorable_Code_Point}|[\uFFF9-\uFFFB]|(?![\t\n\r])\p{Cc}`;

const pattern = new RegExp(`(${visibleSequences})|${hiddenCharacter}`, "gu");

/** Replace each character that a person cannot see, and keep all the others. */
export function replaceHiddenText(
  text: string,
  replacement: (character: string) => string,
): string {
  return text.replace(pattern, (match: string, visible: string | undefined) =>
    visible ?? replacement(match));
}

/** Remove each character that a person cannot see. */
export function withoutHiddenText(text: string): string {
  return replaceHiddenText(text, () => "");
}
