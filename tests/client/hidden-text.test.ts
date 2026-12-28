import {describe, expect, test} from "vitest";

import {visibleText} from "../../apps/web/src/lib/visible-text.js";
import {withoutHiddenText} from "../../src/core/hidden-text.js";

/** One character of each group that Unicode or this rule names as invisible. */
const hiddenCharacters = [
  0x00, 0x1b, 0x7f, 0x9f, 0xad, 0x34f, 0x61c, 0x115f, 0x180e, 0x200b, 0x200c, 0x200d, 0x200e,
  0x200f, 0x202a, 0x202e, 0x2060, 0x2061, 0x2064, 0x2066, 0x2069, 0x206f, 0x3164, 0xfe00, 0xfe0f,
  0xfeff, 0xffa0, 0xfff9, 0x1d173, 0xe0001, 0xe0020, 0xe0041, 0xe007f, 0xe0100, 0xe01ef,
];

const flag = (region: string) =>
  `\u{1F3F4}${Array.from(region, (letter) => String.fromCodePoint(0xe0000 + (letter.codePointAt(0) ?? 0))).join("")}\u{E007F}`;

describe("characters that a person cannot see", () => {
  test("the screen shows the code of each character that the server removes", () => {
    for (const code of hiddenCharacters) {
      const text = `left${String.fromCodePoint(code)}right`;
      expect(visibleText(text)).toBe(`left\\u{${code.toString(16)}}right`);
      expect(withoutHiddenText(text)).toBe("leftright");
    }
  });

  test("text, white space, emoji, and joined letters stay as they are", () => {
    for (
      const text of [
        "Ação: 5 < 6 — 日本語, עברית, עִבְרִית\r\n\tindented\u00A0end",
        "👍🏽 ❤️ ☎︎ 1️⃣ #️⃣ 🇧🇷 👨‍👩‍👧‍👦 🏳️‍🌈 🕵🏽‍♂️ 👩🏾‍🦱",
        `${flag("gbeng")} ${flag("gbsct")} ${flag("gbwls")}`,
        "می\u200Cخواهم क्\u200Dष",
      ]
    ) {
      expect(visibleText(text)).toBe(text);
      expect(withoutHiddenText(text)).toBe(text);
    }
  });

  test("an emoji or a joined letter keeps no more than its own sequence", () => {
    expect(withoutHiddenText("👍\uFE0F\uFE0F\u200D\u200D.")).toBe("👍\uFE0F.");
    expect(withoutHiddenText(flag("gbengabc"))).toBe("\u{1F3F4}");
    expect(withoutHiddenText(`${flag("gbeng")}\u{E0041}`)).toBe(flag("gbeng"));
    expect(withoutHiddenText("می\u200C\u200Cخ a\u200Cb 1\uFE0F")).toBe("میخ ab 1");
  });
});
