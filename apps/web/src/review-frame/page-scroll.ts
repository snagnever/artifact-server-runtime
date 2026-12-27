/** The message with which a page reports the direction of a scroll. */
export const scrollMessageType = "as-page-scroll";

/** "back" is toward the start of the page. */
export type ScrollDirection = "back" | "forward";

/**
 * Make a function that reads the direction from the target of each scroll
 * event. It returns null for a short movement and for a small scroll area,
 * such as a list in the page. The start of the page is always "back".
 *
 * This function is serialized into an inline script and must be self-contained.
 */
export function scrollReader(): (target: EventTarget | null) => ScrollDirection | null {
  const shortestMovement = 32;
  let area: Element | null = null;
  let position = 0;
  let movement = 0;
  return (target) => {
    const scrolled = target instanceof Element ? target : document.scrollingElement;
    if (scrolled === null || scrolled.clientHeight < window.innerHeight / 2) return null;
    // Safari moves a page past its two ends and back again.
    const end = scrolled.scrollHeight - scrolled.clientHeight;
    const next = Math.min(Math.max(scrolled.scrollTop, 0), end);
    const change = next - position;
    position = next;
    // The first event can be a jump to a name in the address.
    if (scrolled !== area) {
      area = scrolled;
      movement = 0;
      return null;
    }
    if (change === 0) return null;
    movement = Math.sign(change) === Math.sign(movement) ? movement + change : change;
    if (next === 0) return "back";
    if (Math.abs(movement) < shortestMovement) return null;
    const direction = movement > 0 ? "forward" : "back";
    movement = 0;
    return direction;
  };
}

/**
 * Run inside the artifact's srcdoc sandbox. Review cannot see the scroll of a
 * page in an opaque frame, so this script reports its direction.
 *
 * This function is serialized into an inline script and must be self-contained.
 */
export function installPageScroll(messageType: string, read: ReturnType<typeof scrollReader>): void {
  document.addEventListener("scroll", (event) => {
    const direction = read(event.target);
    if (direction !== null) window.parent.postMessage({direction, type: messageType}, "*");
  }, {capture: true, passive: true});
}

/** The code of the script, for a document that Review prepares. */
export function pageScrollScript(): string {
  return `(${installPageScroll.toString()})(${JSON.stringify(scrollMessageType)}, (${scrollReader.toString()})());`;
}
