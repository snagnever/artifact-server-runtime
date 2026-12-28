import {type MouseEvent, type ReactNode, type RefObject, useEffect, useLayoutEffect, useRef, useState} from "react";

import {t} from "@/language/language";

import {ArtifactMark} from "./artifact-mark.tsx";
import {ReviewHint} from "./review-hint.tsx";

/** The long entry of the bar appears one time in each load of Review. */
let barHasEntered = false;

/** The bar of the full-screen view, with the button that shows it again. */
export function FocusControlsDock({barRef, children, collapsed, commentsOpen, instant}: {
  readonly barRef: RefObject<HTMLDivElement | null>;
  readonly children: ReactNode;
  readonly collapsed: boolean;
  readonly commentsOpen: boolean;
  readonly instant: boolean;
}) {
  // After the long entry the bar rests. It moves again only when it returns.
  const [entrance, setEntrance] = useState<"first" | "rest" | "again">(() => barHasEntered ? "again" : "first");
  useEffect(() => {
    if (!collapsed) barHasEntered = true;
    if (collapsed || commentsOpen) setEntrance((now) => now === "rest" ? "again" : now);
  }, [collapsed, commentsOpen]);
  return (
    <div
      className="as-focus-controls-dock"
      data-collapsed={collapsed}
      data-comments-open={commentsOpen}
      data-entrance={entrance}
      data-instant={instant}
      onAnimationEnd={(event) => {
        if (event.animationName === "as-bar-open") setEntrance("rest");
      }}
      ref={barRef}
    >
      {children}
    </div>
  );
}

/** Start the motion of a mark at the place of the other mark. */
function moveFrom(mark: HTMLElement, start: DOMRect): void {
  const end = mark.getBoundingClientRect();
  // Under the comments of a narrow screen, the bar has no mark.
  if (start.width === 0 || end.width === 0) return;
  mark.style.setProperty("--as-mark-x", `${start.left - end.left}px`);
  mark.style.setProperty("--as-mark-y", `${start.top - end.top}px`);
  mark.setAttribute("data-moving", "true");
}

/**
 * The mark on the top edge of the bar. It leads to all artifacts. While the
 * menu is open, the mark is on the top edge of the menu, and the bar keeps its
 * shape in a pale color.
 */
export function FocusBarMark({barHidden, href, menuMarkRef, menuOpen, onSelect}: {
  readonly barHidden: boolean;
  /** An artifact in its own window has no way to the list, so its mark is no link. */
  readonly href: string | null;
  readonly menuMarkRef: RefObject<HTMLSpanElement | null>;
  readonly menuOpen: boolean;
  readonly onSelect: () => void;
}) {
  const markRef = useRef<HTMLSpanElement>(null);
  const menuPlace = useRef<DOMRect | null>(null);
  useLayoutEffect(() => {
    if (!menuOpen) {
      if (menuPlace.current !== null && markRef.current !== null) moveFrom(markRef.current, menuPlace.current);
      menuPlace.current = null;
      return undefined;
    }
    markRef.current?.removeAttribute("data-moving");
    // The menu gets its place after the first layout.
    const frame = window.requestAnimationFrame(() => {
      if (markRef.current === null || menuMarkRef.current === null) return;
      menuPlace.current = menuMarkRef.current.getBoundingClientRect();
      moveFrom(menuMarkRef.current, markRef.current.getBoundingClientRect());
    });
    return () => window.cancelAnimationFrame(frame);
  }, [menuMarkRef, menuOpen]);

  const mark = (
    <span
      className="as-focus-mark"
      data-away={menuOpen}
      onAnimationEnd={(event) => {
        // The bar that returns later must not repeat the move.
        if (event.animationName === "as-mark-move") event.currentTarget.removeAttribute("data-moving");
      }}
      ref={markRef}
    >
      <ArtifactMark />
    </span>
  );
  if (href === null) return <span aria-hidden="true" className="as-focus-controls__mark">{mark}</span>;
  return (
    <ReviewHint hint={t("All artifacts")}>
      <a
        aria-label={t("All artifacts")}
        className="as-focus-controls__mark"
        href={href}
        inert={barHidden}
        onClick={(event: MouseEvent<HTMLAnchorElement>) => {
          if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
          event.preventDefault();
          onSelect();
        }}
      >
        {mark}
      </a>
    </ReviewHint>
  );
}

/** The place of the mark on the top edge of the open menu. */
export function FocusMenuMark({markRef}: {readonly markRef: RefObject<HTMLSpanElement | null>}) {
  return (
    <span aria-hidden="true" className="as-focus-mark as-focus-mark--menu" ref={markRef}>
      <ArtifactMark />
    </span>
  );
}
