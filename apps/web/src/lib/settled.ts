/** How long a question stays in one place before the person can accept it. */
export const settlingMilliseconds = 800;

/**
 * Report when an element was visible in one place for the settling time, and
 * when it moves again. A person can then read a question before a click that
 * was meant for something else accepts it. The watch ends when the element
 * leaves the document, or with the returned function.
 */
export function watchSettled(
  element: HTMLElement,
  report: (settled: boolean) => void,
): () => void {
  let place: Place | null = null;
  let since = 0;
  let settled = false;
  let frame = 0;
  const check = (now: number): void => {
    if (!element.isConnected) return;
    const current = placeOf(element);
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

type Place = readonly [x: number, y: number, width: number];

/**
 * Where the element is, without its own transform. A button becomes smaller
 * while a person holds it down, and that is not a move of the question.
 */
function placeOf(element: HTMLElement): Place {
  const around = element.parentElement?.getBoundingClientRect();
  return [
    (around?.x ?? 0) + element.offsetLeft,
    (around?.y ?? 0) + element.offsetTop,
    element.offsetWidth,
  ];
}

function samePlace(left: Place, right: Place): boolean {
  return left.every((value, index) => value === right[index]);
}
