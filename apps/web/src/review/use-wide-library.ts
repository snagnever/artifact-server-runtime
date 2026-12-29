import {useSyncExternalStore} from "react";

/** The width that has space for a page beside the list. `review.css` has the same value. */
const wideLibrary = window.matchMedia("(min-width: 1000px)");

function subscribe(update: () => void): () => void {
  wideLibrary.addEventListener("change", update);
  return () => wideLibrary.removeEventListener("change", update);
}

export function useWideLibrary(): boolean {
  return useSyncExternalStore(subscribe, () => wideLibrary.matches);
}
