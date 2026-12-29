import {type ReactNode, type RefObject, useEffect, useLayoutEffect, useRef, useState} from "react";

import {t} from "@/language/language";
import {errorText} from "@/lib/presentation";

import {type CardSide, placeCard, type SelectionPlace} from "./page-comment-place.ts";

/** The bar of the full-screen view, with its mark and its distance from the edge. */
const barHeight = 82;

/**
 * The editor of a new comment over the page in full screen. The page keeps its
 * size and its scroll. The card goes beside the selected part of the page, and a
 * comment without a selection goes above the bar.
 */
export function PageCommentCard({barHidden, cardRef, children, error, onClosed, place}: {
  readonly barHidden: boolean;
  readonly cardRef: RefObject<HTMLElement | null>;
  readonly children: ReactNode;
  readonly error: Error | null;
  /** The card left with the focus of the person. */
  readonly onClosed: () => void;
  readonly place: SelectionPlace;
}) {
  // An error from before this card belongs to another comment.
  const [earlierError] = useState(error);
  const side = useRef<CardSide | null>(null);

  useLayoutEffect(() => {
    const card = cardRef.current;
    const page = card?.offsetParent;
    if (!card || !page) return undefined;
    const viewport = window.visualViewport;
    const move = (): void => {
      const box = page.getBoundingClientRect();
      // An on-screen keyboard covers the lower part of a tablet.
      const top = Math.max(box.top, viewport?.offsetTop ?? 0);
      const end = Math.min(
        box.bottom - (barHidden ? 0 : barHeight),
        viewport === null ? box.bottom : viewport.offsetTop + viewport.height,
      );
      const next = placeCard({
        area: {height: end - top, left: box.left, top, width: box.width},
        card: {height: card.offsetHeight, width: card.offsetWidth},
        last: side.current,
        target: place.box,
      });
      side.current = next.side;
      card.dataset["side"] = next.side ?? "bar";
      card.style.left = `${next.left - box.left}px`;
      card.style.top = `${next.top - box.top}px`;
    };
    let size = `${page.clientWidth} ${page.clientHeight}`;
    const observer = new ResizeObserver(() => {
      const now = `${page.clientWidth} ${page.clientHeight}`;
      if (now === size) {
        move();
        return;
      }
      size = now;
      // The page has a new layout, and the frame reports the place after a scroll.
      place.set(null);
    });
    observer.observe(card);
    observer.observe(page);
    const stop = place.subscribe(move);
    viewport?.addEventListener("resize", move);
    viewport?.addEventListener("scroll", move);
    move();
    return () => {
      observer.disconnect();
      stop();
      viewport?.removeEventListener("resize", move);
      viewport?.removeEventListener("scroll", move);
    };
  }, [barHidden, cardRef, place]);

  const closed = useRef(onClosed);
  useEffect(() => {
    closed.current = onClosed;
  });
  useEffect(() => () => {
    window.requestAnimationFrame(() => {
      if (document.activeElement === document.body) closed.current();
    });
  }, []);

  return (
    <section aria-label={t("New comment")} className="as-comments as-page-comment" ref={cardRef}>
      {error === null || error === earlierError ? null : (
        <p className="as-comments__error" role="alert">{errorText(error)}</p>
      )}
      {children}
    </section>
  );
}
