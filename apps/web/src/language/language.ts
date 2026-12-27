import type {pt} from "./pt.ts";

/*
 * The language of the interface. The key of each text is its English text, so
 * English needs no file. The files of the other languages load only for the
 * people who use them. Texts for agents (WebMCP, prompts, and guides) stay in
 * English.
 */

/** A language that the interface has. */
export type Language = "en" | "es" | "pt";

/** What a person selects in Settings. Auto uses the language of the browser. */
export type LanguageChoice = Language | "auto";

/**
 * Each English text of the interface. A text with two meanings has a note after
 * "##", which only the translations use.
 */
export type Message = keyof typeof pt;

/** The translation of each text. */
export type Translations = Readonly<Record<Message, string>>;

type ValueName<Text extends string> =
  Text extends `${string}{${infer Name}}${infer Rest}` ? Name | ValueName<Rest> : never;

/** The values that a text needs: one for each name in braces. */
type ValueArguments<Name extends string, Value> = [Name] extends [never]
  ? []
  : [values: Readonly<Record<Name, Value>>];

type PlainMessageMap = {
  [Text in Message]: [ValueName<Text>] extends [never] ? Text : never;
};

/** A text without values. Constants use this type, and the component translates. */
export type PlainMessage = PlainMessageMap[Message];

interface LanguageState {
  readonly language: Language;
  /** The locale of dates and numbers. */
  readonly locale: string;
  readonly translations: Translations | null;
}

const storageKey = "artifact-review-language";

/** The language tag of the texts, for the document and for dates and numbers. */
const languageTags = {en: "en", es: "es", pt: "pt-BR"} as const satisfies Record<Language, string>;

const listeners = new Set<() => void>();
let choice: LanguageChoice = "auto";
let state: LanguageState = {language: "en", locale: "en", translations: null};

function isLanguage(value: string | null): value is Language {
  return value === "en" || value === "es" || value === "pt";
}

function languageOfTag(tag: string): string {
  return tag.split("-", 1)[0]?.toLowerCase() ?? "";
}

/** The first language of the person that the interface has, or English. */
export function preferredLanguage(tags: readonly string[]): Language {
  for (const tag of tags) {
    const language = languageOfTag(tag);
    if (isLanguage(language)) return language;
  }
  return "en";
}

/** Keep the dates and numbers of the person's region when it has the language. */
export function localeOf(language: Language, tags: readonly string[]): string {
  return tags.find((tag) => languageOfTag(tag) === language) ?? languageTags[language];
}

async function loadTranslations(language: Language): Promise<Translations | null> {
  if (language === "en") return null;
  return language === "es" ? (await import("./es.ts")).es : (await import("./pt.ts")).pt;
}

function storedChoice(stored: string | null): LanguageChoice {
  return isLanguage(stored) ? stored : "auto";
}

function readStorage(): string | null {
  try {
    return window.localStorage.getItem(storageKey);
  } catch {
    return null;
  }
}

function notifyListeners(): void {
  for (const listener of listeners) listener();
}

/** Load the language of a choice. The interface stays in use while it loads. */
async function applyChoice(next: LanguageChoice): Promise<void> {
  choice = next;
  // The choice shows immediately, and the texts follow when their file is here.
  notifyListeners();
  const language = next === "auto" ? preferredLanguage(navigator.languages) : next;
  let loaded: LanguageState;
  try {
    loaded = {
      language,
      locale: localeOf(language, navigator.languages),
      translations: await loadTranslations(language),
    };
  } catch {
    // Without its file, a language cannot show. The current one stays.
    loaded = state;
  }
  // The person made another choice during the load.
  if (choice !== next) return;
  state = loaded;
  document.documentElement.lang = languageTags[state.language];
  notifyListeners();
}

/** Load the language before the first component renders. */
export async function startLanguage(): Promise<void> {
  window.addEventListener("languagechange", () => {
    if (choice === "auto") void applyChoice("auto");
  });
  // Another tab of Review changed the language. A null key means a cleared storage.
  window.addEventListener("storage", (event) => {
    if (event.key === storageKey || event.key === null) void applyChoice(storedChoice(event.newValue));
  });
  await applyChoice(storedChoice(readStorage()));
}

export async function chooseLanguage(next: LanguageChoice): Promise<void> {
  try {
    window.localStorage.setItem(storageKey, next);
  } catch {
    // The choice stays in this tab when browser storage is unavailable.
  }
  await applyChoice(next);
}

export function subscribeToLanguage(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function languageChoice(): LanguageChoice {
  return choice;
}

export function currentLanguage(): Language {
  return state.language;
}

/** The locale for dates and numbers. */
export function currentLocale(): string {
  return state.locale;
}

export function formatNumber(value: number): string {
  return value.toLocaleString(state.locale);
}

/** The text in the current language, with the names in braces still in it. */
export function template(message: Message): string {
  return state.translations?.[message] ?? message.split("##", 1)[0] ?? message;
}

function fill(text: string, values: Readonly<Record<string, number | string>>): string {
  return text.replace(/\{(\w+)\}/gu, (name, key: string) => String(values[key] ?? name));
}

/** Translate one text of the interface. */
export function t<Text extends Message>(
  message: Text,
  ...[values]: ValueArguments<ValueName<Text>, number | string>
): string {
  return values === undefined ? template(message) : fill(template(message), values);
}

/** Translate a text with {count}, which has one form for 1 and one for the rest. */
export function plural<One extends Message, Other extends Message>(
  count: number,
  one: One,
  other: Other,
  ...[values]: ValueArguments<Exclude<ValueName<One | Other>, "count">, number | string>
): string {
  return fill(template(count === 1 ? one : other), {...values, count: formatNumber(count)});
}
