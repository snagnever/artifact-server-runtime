import {readdirSync, readFileSync} from "node:fs";
import {join} from "node:path";

import {expect, test} from "vitest";

import {es} from "../../apps/web/src/language/es.js";
import {localeOf, plural, preferredLanguage, t} from "../../apps/web/src/language/language.js";
import {pt} from "../../apps/web/src/language/pt.js";

const webSource = join(import.meta.dirname, "../../apps/web/src");

/** The names in braces, which the interface replaces with values. */
function valueNames(text: string): string[] {
  return [...text.matchAll(/\{\w+\}/gu)].map(([name]) => name).toSorted();
}

function interfaceSource(): string {
  return readdirSync(webSource, {recursive: true, withFileTypes: true})
    .filter((entry) => entry.isFile() && /\.tsx?$/u.test(entry.name))
    .filter((entry) => entry.name !== "es.ts" && entry.name !== "pt.ts")
    .map((entry) => readFileSync(join(entry.parentPath, entry.name), "utf8"))
    .join("\n");
}

test.each([["Portuguese", pt], ["Spanish", es]] as const)(
  "%s has a text for each English text, with the same values",
  (_name, translations) => {
    expect.hasAssertions();
    expect(Object.keys(translations).toSorted()).toEqual(Object.keys(pt).toSorted());
    const wrong = Object.entries(translations).filter(([message, translated]) =>
      translated.trim() === ""
      || translated.includes("##")
      || valueNames(message).join() !== valueNames(translated).join());
    expect(wrong).toEqual([]);
  },
);

test("each translated text is still in the interface", () => {
  expect.hasAssertions();
  const source = interfaceSource();
  expect(Object.keys(pt).filter((message) => !source.includes(JSON.stringify(message))))
    .toEqual([]);
});

test("the first language of the person that the interface has is the language", () => {
  expect.hasAssertions();
  expect(preferredLanguage(["pt-PT", "en"])).toBe("pt");
  expect(preferredLanguage(["de-DE", "es-419", "en-US"])).toBe("es");
  expect(preferredLanguage(["EN-gb", "pt"])).toBe("en");
  expect(preferredLanguage(["de", "fr-CA"])).toBe("en");
  expect(preferredLanguage([])).toBe("en");
});

test("dates and numbers follow the region of the person in the language of the texts", () => {
  expect.hasAssertions();
  expect(localeOf("en", ["pt-BR", "en-GB"])).toBe("en-GB");
  expect(localeOf("es", ["pt-BR", "es-MX"])).toBe("es-MX");
  expect(localeOf("pt", ["en-US"])).toBe("pt-BR");
});

test("English shows the key without its note, and puts the values in it", () => {
  expect.hasAssertions();
  expect(t("Review##a group of permissions")).toBe("Review");
  expect(t("Copy {name}", {name: "$& {count}"})).toBe("Copy $& {count}");
  expect(plural(1, "{count} open comment across versions", "{count} open comments across versions"))
    .toBe("1 open comment across versions");
  expect(plural(1_200, "{count} open comment across versions", "{count} open comments across versions"))
    .toBe("1,200 open comments across versions");
});
