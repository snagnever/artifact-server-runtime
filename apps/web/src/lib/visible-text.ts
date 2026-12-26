// These characters change the order of the text on the screen, so the person
// could read another text than the one that the page sent.
const directionMarks = /[\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069]/gu;

/** Show each character that changes the direction of the text as its code. */
export function visibleText(text: string): string {
  return text.replaceAll(
    directionMarks,
    (mark) => `\\u{${(mark.codePointAt(0) ?? 0).toString(16)}}`,
  );
}
