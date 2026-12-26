import type {CommentTarget} from "./protocol.ts";

/** The length of the text that Review compares when it finds the element again. */
const comparedTextLength = 180;
const maximumPathDepth = 40;
const maximumSelectorLength = 1_024;

/**
 * Describe one element of the page so that Review can mark it for each reader.
 * Returns null if nothing identifies the element: it is not in the page, or it
 * has no ID and no text.
 */
export function commentTarget(element: Element): CommentTarget | null {
  const selector = selectorOf(element);
  if (selector === null || selector.length > maximumSelectorLength) return null;
  const text = (element.textContent ?? "").replaceAll(/\s+/gu, " ").trim()
    .slice(0, comparedTextLength);
  // Without a text, only an ID proves that a later page has the same element.
  if (text === "" && selector !== `#${CSS.escape(element.id)}`) return null;
  const tagName = element.tagName.toLowerCase();
  const label = element.getAttribute("aria-label") ?? element.getAttribute("alt");
  return {label: label?.trim().slice(0, 64) || tagName, selector, tagName, text};
}

function selectorOf(element: Element): string | null {
  const path: string[] = [];
  let current: Element | null = element;
  while (current !== null && path.length < maximumPathDepth) {
    const byId = `#${CSS.escape(current.id)}`;
    const step = current.id !== "" && selects(byId, current) ? byId : positionOf(current);
    path.unshift(step);
    const selector = path.join(" > ");
    if (selects(selector, element)) return selector;
    current = current.parentElement;
  }
  return null;
}

function selects(selector: string, element: Element): boolean {
  const found = document.querySelectorAll(selector);
  return found.length === 1 && found[0] === element;
}

function positionOf(element: Element): string {
  const siblings = Array.from(element.parentElement?.children ?? [])
    .filter(({tagName}) => tagName === element.tagName);
  const name = CSS.escape(element.localName);
  return siblings.length < 2
    ? name
    : `${name}:nth-of-type(${siblings.indexOf(element) + 1})`;
}
