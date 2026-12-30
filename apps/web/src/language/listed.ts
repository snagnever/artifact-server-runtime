import {currentLocale} from "./language.ts";

/** The names in one text, as the language of the person writes a list. */
export function listed(names: readonly string[]): string {
  return new Intl.ListFormat(currentLocale()).format(names);
}
