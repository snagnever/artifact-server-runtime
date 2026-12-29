/** Review puts this text before the comment whose mark a page must follow. */
export const followMarkPrefix = "as-page-follow-mark:";

/** The message with which a page reports the place of that mark. */
export const markPlaceMessageType = "as-page-mark-place";

/** A button of the viewer. Marks that are too near have one, with all of them. */
interface ViewerMark extends HTMLElement {
  readonly _group?: readonly {readonly id: string}[];
}

/**
 * Run inside the artifact's srcdoc sandbox. The viewer draws the marks of the
 * comments in its own layer and reports only a click on them. This script
 * reports where one mark is, and reports it again when the viewer moves the
 * mark. Without a visible mark the place is null.
 *
 * The viewer scrolls a comment only to the edge of the window, where the bar of
 * Review covers it. For a mark that was not visible, this script continues to
 * the middle.
 *
 * This function is serialized into an inline script and must be self-contained.
 */
export function installMarkPlace(followPrefix: string, messageType: string): void {
  const hostSelector = "[data-plannotator-overlay-host]";
  let followed = "";
  let reported: string | null = null;
  let layer: ShadowRoot | null = null;
  /** Until this time, the first place of the mark is the result of the scroll. */
  let scrollsUntil = 0;

  const report = (): void => {
    if (followed === "") return;
    let rect = null;
    for (const button of layer?.querySelectorAll<ViewerMark>("[data-plannotator-marker]") ?? []) {
      const {height, left, top, width} = button.getBoundingClientRect();
      const {_group: group} = button;
      const shows = button.dataset["annotationId"] === followed || group?.some(({id}) => id === followed);
      if (width === 0 || !shows) continue;
      rect = {height, left, top, width};
      break;
    }
    if (rect !== null && performance.now() < scrollsUntil) {
      scrollsUntil = 0;
      if (rect.top + rect.height > window.innerHeight - 120) {
        const less = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
        window.scrollBy({behavior: less ? "instant" : "smooth", top: rect.top - window.innerHeight / 2});
      }
    }
    const message = JSON.stringify(rect);
    if (message === reported) return;
    reported = message;
    window.parent.postMessage({id: followed, rect, type: messageType}, "*");
  };
  const moves = new MutationObserver(report);
  /** The viewer makes its layer for the first mark, so the layer can come later. */
  const findLayer = (): void => {
    const found = document.querySelector(hostSelector)?.shadowRoot ?? null;
    if (found === layer) return;
    layer = found;
    moves.disconnect();
    if (found !== null) {
      moves.observe(found, {attributeFilter: ["style"], attributes: true, childList: true, subtree: true});
    }
    report();
  };
  const layers = new MutationObserver(findLayer);

  window.addEventListener("message", (event: MessageEvent<unknown>) => {
    if (event.source !== window.parent) return;
    const message = String(event.data);
    if (!message.startsWith(followPrefix)) return;
    followed = message.slice(followPrefix.length);
    reported = null;
    layer = null;
    layers.disconnect();
    moves.disconnect();
    if (followed === "") return;
    layers.observe(document.documentElement, {childList: true});
    findLayer();
    report();
    scrollsUntil = reported === "null" ? performance.now() + 1_500 : 0;
  });
}

/** The code of the script, for a document that Review prepares. */
export function markPlaceScript(): string {
  return `(${installMarkPlace.toString()})(${JSON.stringify(followMarkPrefix)}, ${JSON.stringify(markPlaceMessageType)});`;
}
