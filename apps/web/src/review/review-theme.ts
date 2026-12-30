import {useSyncExternalStore} from "react";

/** The theme that a person chooses for Review and for the pages in it. */
export type ThemeChoice = "auto" | "dark" | "light";

const storageKey = "artifact-review-theme";
const darkDevice = window.matchMedia("(prefers-color-scheme: dark)");
const listeners = new Set<() => void>();
let choice = storedChoice(readStorage());

function readStorage(): string | null {
  try {
    return window.localStorage.getItem(storageKey);
  } catch {
    return null;
  }
}

/**
 * Earlier versions stored "dawn" after a choice of the light theme. They stored
 * "moon" for each person, also without a choice, so it names no choice.
 */
function storedChoice(stored: string | null): ThemeChoice {
  if (stored === "light" || stored === "dawn") return "light";
  return stored === "dark" ? "dark" : "auto";
}

/** Whether Review is dark now, from the choice or from the device. */
export function reviewIsDark(): boolean {
  return choice === "auto" ? darkDevice.matches : choice === "dark";
}

/** Give the document the theme, and tell each component that reads it. */
function applyTheme(): void {
  const dark = reviewIsDark();
  document.documentElement.dataset["reviewTheme"] = dark ? "moon" : "dawn";
  document.documentElement.classList.toggle("dark", dark);
  for (const listener of listeners) listener();
}

/** Start the theme before the first component renders. */
export function startReviewTheme(): void {
  applyTheme();
  darkDevice.addEventListener("change", applyTheme);
  // Another tab of Review changed the theme. A null key means a cleared storage.
  window.addEventListener("storage", (event) => {
    if (event.key !== storageKey && event.key !== null) return;
    choice = storedChoice(event.newValue);
    applyTheme();
  });
}

export function chooseTheme(next: ThemeChoice): void {
  choice = next;
  try {
    window.localStorage.setItem(storageKey, next);
  } catch {
    // The choice stays in this tab when browser storage is unavailable.
  }
  applyTheme();
}

/** Call the listener after each change between light and dark. */
export function subscribeToReviewTheme(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useReviewTheme() {
  return {
    choice: useSyncExternalStore(subscribeToReviewTheme, () => choice),
    dark: useSyncExternalStore(subscribeToReviewTheme, reviewIsDark),
  };
}
