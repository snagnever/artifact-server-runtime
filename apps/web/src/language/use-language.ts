import {useSyncExternalStore} from "react";

import {currentLanguage, languageChoice, subscribeToLanguage} from "./language.ts";

/** Render the component again when the language changes. */
export function useLanguage() {
  return {
    choice: useSyncExternalStore(subscribeToLanguage, languageChoice),
    language: useSyncExternalStore(subscribeToLanguage, currentLanguage),
  };
}
