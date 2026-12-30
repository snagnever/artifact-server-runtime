/** Review puts this text before "on" in Comment mode and before "off" in all other modes. */
export const keyboardPassagesPrefix = "as-page-keyboard-passages:";

/** With this message Review moves the keyboard to a passage of the page. */
export const choosePassageMessage = "as-page-choose-passage";

/** With this message a page says that the next comment comes from the keyboard. */
export const passageChosenMessageType = "as-page-passage-chosen";

/** The viewer in the page draws the outline and opens the comment for this event. */
const targetEventType = "plannotator-keyboard-target";

/**
 * Run inside the artifact's srcdoc sandbox. In Comment mode, Tab and the arrows
 * move through the passages of the page, and Enter comments on one. A passage is
 * a block with its own text, an image, or a control. The focus moves to the
 * passage, so a screen reader reads it. Before the first passage and after the
 * last one, Tab leaves the page as usual.
 *
 * This function is serialized into an inline script and must be self-contained.
 */
export function installKeyboardPassages(
  modePrefix: string,
  chooseMessage: string,
  chosenMessageType: string,
  eventType: string,
): void {
  const mark = "data-as-passage";
  const ignored = "script,style,noscript,template,[inert],[data-plannotator-vim-ui],[data-plannotator-overlay-host]";
  const single = "img,video,audio,canvas,iframe,object,button,input,select,textarea,progress,meter";
  /** The space at the bottom that the bar of Review covers. */
  const covered = 96;
  let active = false;
  let current: HTMLElement | SVGElement | null = null;

  /** The passages in the order of the page. */
  const passages = (): readonly (HTMLElement | SVGElement)[] => {
    const found = new Set<HTMLElement | SVGElement>();
    const add = (element: Element | null): void => {
      if (!(element instanceof HTMLElement || element instanceof SVGElement)) return;
      const {height, width} = element.getBoundingClientRect();
      if (height === 0 || width === 0) return;
      if (element.checkVisibility({checkOpacity: true, checkVisibilityCSS: true})) found.add(element);
    };
    const walker = document.createTreeWalker(
      document.body,
      NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT,
      (node) => {
        if (!(node instanceof Element)) {
          return node.nodeValue?.trim() ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP;
        }
        if (node.matches(ignored)) return NodeFilter.FILTER_REJECT;
        if (node.matches(single) || node instanceof SVGSVGElement) {
          add(node);
          return NodeFilter.FILTER_REJECT;
        }
        return NodeFilter.FILTER_SKIP;
      },
    );
    while (walker.nextNode() !== null) {
      // The passage is the block around the text. A text directly in the body has
      // only the element in its line.
      let passage: Element | null = null;
      for (let element = walker.currentNode.parentElement; element !== null; element = element.parentElement) {
        if (element === document.body) break;
        const {display} = getComputedStyle(element);
        if (display === "contents") continue;
        passage = element;
        if (display !== "inline") break;
      }
      add(passage);
    }
    // A block can start before a passage in it and have text after that passage.
    return [...found].toSorted((a, b) =>
      a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1);
  };

  const tell = (element: Element, detail: "choose" | "hide" | "show"): void => {
    element.dispatchEvent(new CustomEvent(eventType, {bubbles: true, detail}));
  };
  const release = (): void => {
    if (current === null) return;
    if (current.getAttribute(mark) === "added") current.removeAttribute("tabindex");
    current.removeAttribute(mark);
    if (active) tell(current, "hide");
    current = null;
  };
  const moveTo = (passage: HTMLElement | SVGElement): void => {
    if (passage !== current) {
      release();
      current = passage;
      const focusable = passage.tabIndex >= 0 || passage.hasAttribute("tabindex");
      passage.setAttribute(mark, focusable ? "" : "added");
      if (!focusable) passage.setAttribute("tabindex", "-1");
    }
    passage.focus({preventScroll: true});
    const {bottom, height, top} = passage.getBoundingClientRect();
    if (top < 32 || bottom > window.innerHeight - covered) {
      passage.scrollIntoView({
        behavior: "instant",
        block: height > window.innerHeight - 2 * covered ? "start" : "center",
        inline: "nearest",
      });
    }
    tell(passage, "show");
  };
  /** The first passage that the person sees. */
  const firstInView = (all: readonly (HTMLElement | SVGElement)[]): HTMLElement | SVGElement | undefined =>
    all.find((passage) => {
      const {top} = passage.getBoundingClientRect();
      return top >= 0 && top < window.innerHeight - covered;
    }) ?? all[0];
  /** The passage beside the focus, or undefined at the end of the page. */
  const beside = (step: -1 | 1): HTMLElement | SVGElement | undefined => {
    const all = passages();
    const {activeElement} = document;
    if (activeElement === null || activeElement === document.body) {
      return step === 1 ? firstInView(all) : undefined;
    }
    const index = all.findIndex((passage) => passage === activeElement);
    if (index !== -1) return all[index + step];
    const follows = (passage: Element): boolean => Boolean(
      activeElement.compareDocumentPosition(passage) & Node.DOCUMENT_POSITION_FOLLOWING,
    );
    return step === 1 ? all.find(follows) : all.findLast((passage) => !follows(passage));
  };

  const next = (event: KeyboardEvent): HTMLElement | SVGElement | undefined => {
    if (event.key === "Tab") return beside(event.shiftKey ? -1 : 1);
    // Without a passage, the other keys keep their function in the page.
    if (current === null || document.activeElement !== current || event.shiftKey) return undefined;
    switch (event.key) {
      case "ArrowDown":
      case "ArrowRight":
        return beside(1) ?? current;
      case "ArrowLeft":
      case "ArrowUp":
        return beside(-1) ?? current;
      case "End":
        return passages().at(-1);
      case "Home":
        return passages()[0];
      default:
        return undefined;
    }
  };
  window.addEventListener("keydown", (event) => {
    if (!active || event.altKey || event.ctrlKey || event.metaKey || event.isComposing) return;
    if (event.key === "Enter" && current !== null && document.activeElement === current) {
      event.preventDefault();
      event.stopImmediatePropagation();
      if (event.repeat) return;
      window.parent.postMessage({type: chosenMessageType}, "*");
      tell(current, "choose");
      return;
    }
    const passage = next(event);
    if (passage === undefined) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    moveTo(passage);
  }, true);
  document.addEventListener("focusin", ({target}) => {
    if (target !== current) release();
  });
  window.addEventListener("blur", () => {
    if (active && current !== null) tell(current, "hide");
  });

  window.addEventListener("message", (event: MessageEvent<unknown>) => {
    if (event.source !== window.parent) return;
    if (event.data === `${modePrefix}on`) active = true;
    if (event.data === `${modePrefix}off`) {
      active = false;
      // The focus stays on the passage until the person moves it.
      if (document.activeElement !== current) release();
    }
    if (event.data !== chooseMessage || !active) return;
    const passage = current?.isConnected ? current : firstInView(passages());
    if (passage !== undefined) moveTo(passage);
  });

  const style = document.createElement("style");
  // The viewer draws an outline, so a second one is only noise.
  style.textContent = `@media not (forced-colors: active) { [${mark}]:focus { outline: none !important; } }`;
  document.head.append(style);
}

/** The code of the script, for a document that Review prepares. */
export function keyboardPassagesScript(): string {
  const values = [
    keyboardPassagesPrefix, choosePassageMessage, passageChosenMessageType, targetEventType,
  ];
  return `(${installKeyboardPassages.toString()})(${values.map((value) => JSON.stringify(value)).join(", ")});`;
}
