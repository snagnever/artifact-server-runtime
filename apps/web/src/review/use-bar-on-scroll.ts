import {useCallback, useEffect, useRef, useState, type RefObject} from "react";

import type {ScrollDirection} from "@/review-frame/page-scroll";

/** The width at which the bar becomes compact. `review.css` has the same value. */
const compactScreen = window.matchMedia("(max-width: 68rem)");

/** A page can continue to move after the person asks for the bar. */
const shownForMilliseconds = 2_000;

/**
 * On a narrow screen the bar covers a part of the page. It leaves while the
 * person reads forward, and returns when the person goes back.
 */
export function useBarOnScroll({bar, inUse, pageKey}: {
  readonly bar: RefObject<HTMLElement | null>;
  /** The person comments or has a menu open, so the bar stays. */
  readonly inUse: boolean;
  /** A page that opens shows the bar. */
  readonly pageKey: string;
}) {
  const [awayFrom, setAwayFrom] = useState<string | null>(null);
  const shownAt = useRef(Number.NEGATIVE_INFINITY);

  useEffect(() => {
    const show = (): void => setAwayFrom(null);
    compactScreen.addEventListener("change", show);
    return () => compactScreen.removeEventListener("change", show);
  }, []);

  const onPageScroll = useCallback((direction: ScrollDirection): void => {
    if (direction === "back") {
      setAwayFrom(null);
      return;
    }
    if (inUse || !compactScreen.matches) return;
    if (performance.now() - shownAt.current < shownForMilliseconds) return;
    // An open popover belongs to its button, and the keyboard needs its focus.
    const busy = bar.current?.querySelector('[aria-expanded="true"], :focus-visible') ?? null;
    if (busy !== null) return;
    setAwayFrom(pageKey);
  }, [bar, inUse, pageKey]);

  const show = useCallback((): void => {
    shownAt.current = performance.now();
    setAwayFrom(null);
  }, []);

  return {away: awayFrom === pageKey && !inUse, onPageScroll, show};
}
