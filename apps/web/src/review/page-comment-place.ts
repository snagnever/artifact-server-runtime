import type {PageBox} from "@/review-frame/protocol";

/** The space between the card and the selected part of the page. */
const gap = 10;
/** The bar of the full-screen view, with its mark and its distance from the edge. */
export const barHeight = 82;
/** The space between the card and the edge of the page. */
const margin = 12;

export type CardSide = "above" | "below" | "left" | "right";

interface CardPlace {
  readonly left: number;
  /** Null when no side has room, so the card is above the bar. */
  readonly side: CardSide | null;
  readonly top: number;
}

/**
 * Where a part of the page is in the window. The frame reports it after each
 * scroll, so only the card reads it and the rest of Review does not render again.
 */
export class PagePlace {
  #box: PageBox | null = null;
  readonly #listeners = new Set<() => void>();
  /** The frame also reports this place after a change of the size of the page. */
  readonly followsSize: boolean;

  constructor({followsSize}: {readonly followsSize: boolean}) {
    this.followsSize = followsSize;
  }

  get box(): PageBox | null {
    return this.#box;
  }

  set(box: PageBox | null): void {
    this.#box = box;
    for (const listener of this.#listeners) listener();
  }

  subscribe(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  }
}

function between(value: number, least: number, most: number): number {
  return Math.max(least, Math.min(value, most));
}

/**
 * Put the card beside the target and not over it. The card keeps its last side
 * while that side has room. The page can report a wrong box, so the result is
 * always inside the area.
 */
export function placeCard({area, card, last, target}: {
  readonly area: PageBox;
  readonly card: {readonly height: number; readonly width: number};
  readonly last: CardSide | null;
  readonly target: PageBox | null;
}): CardPlace {
  const right = area.left + area.width - margin - card.width;
  const bottom = area.top + area.height - margin - card.height;
  const fitX = (left: number): number => between(left, area.left + margin, Math.max(area.left + margin, right));
  const fitY = (top: number): number => between(top, area.top + margin, Math.max(area.top + margin, bottom));
  if (target !== null) {
    // The bar can cover a target at the end of the page.
    const end = area.top + area.height;
    const underBar = target.top > end - margin && target.top < end + barHeight;
    const places = {
      above: {left: fitX(target.left), top: underBar ? bottom : target.top - gap - card.height},
      below: {left: fitX(target.left), top: target.top + target.height + gap},
      left: {left: target.left - gap - card.width, top: fitY(target.top)},
      right: {left: target.left + target.width + gap, top: fitY(target.top)},
    } satisfies Record<CardSide, {readonly left: number; readonly top: number}>;
    const sides: readonly CardSide[] = ["below", "above", "right", "left"];
    for (const side of last === null ? sides : [last, ...sides]) {
      const {left, top} = places[side];
      if (left === fitX(left) && top === fitY(top)) return {left, side, top};
    }
  }
  return {left: fitX(area.left + (area.width - card.width) / 2), side: null, top: fitY(bottom)};
}
