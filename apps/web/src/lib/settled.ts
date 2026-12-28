/** How long a question stays in one place before the person can accept it. */
export const settlingMilliseconds = 800;

/**
 * Report when an element was visible in one place for the settling time, and
 * when it moves again. A person can then read a question before a click that
 * was meant for something else accepts it. The watch ends when the element
 * leaves the document, or with the returned function.
 */
export function watchSettled(
  element: Element,
  report: (settled: boolean) => void,
): () => void {
  let place: DOMRect | null = null;
  let since = 0;
  let settled = false;
  let frame = 0;
  const check = (now: number): void => {
    if (!element.isConnected) return;
    const current = element.getBoundingClientRect();
    if (place === null || !samePlace(place, current)) {
      place = current;
      since = now;
    }
    const next = now - since >= settlingMilliseconds;
    if (next !== settled) {
      settled = next;
      report(settled);
    }
    frame = window.requestAnimationFrame(check);
  };
  frame = window.requestAnimationFrame(check);
  return () => window.cancelAnimationFrame(frame);
}

function samePlace(left: DOMRect, right: DOMRect): boolean {
  return left.x === right.x && left.y === right.y && left.width === right.width;
}
