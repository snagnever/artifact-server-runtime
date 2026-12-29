import {type RefObject, useLayoutEffect, useRef} from "react";

const lessMotion = window.matchMedia("(prefers-reduced-motion: reduce)");

/**
 * Slide the mark of the open tab from the place of the last one. The mark is the
 * `::before` of the open tab, so it has its place and its size without this hook.
 */
export function useTabMarker(tabs: RefObject<HTMLElement | null>, active: string): void {
  const last = useRef<{readonly left: number; readonly width: number} | null>(null);
  useLayoutEffect(() => {
    const tab = tabs.current?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]');
    if (!tab) return;
    const from = last.current;
    const left = tab.offsetLeft;
    const width = tab.offsetWidth;
    last.current = {left, width};
    if (from === null || width === 0 || lessMotion.matches) return;
    tab.animate([
      {transform: `translateX(${from.left - left}px) scaleX(${from.width / width})`},
      {transform: "none"},
    ], {duration: 160, easing: "cubic-bezier(0.2, 0.8, 0.2, 1)", pseudoElement: "::before"});
  }, [active, tabs]);
}
