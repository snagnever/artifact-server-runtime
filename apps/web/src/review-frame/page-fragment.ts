/** Review puts this text before the `#name` that it sends to a page. */
export const setFragmentPrefix = "as-page-set-fragment:";

/** The message with which a page reports the `#name` of its address. */
export const fragmentMessageType = "as-page-fragment";

/**
 * Run inside the artifact's srcdoc sandbox, before the code of the page. The
 * document has the address `about:srcdoc`, so it knows nothing of the `#name`
 * in the address of Review. This script gives it the same `#name`, and reports
 * each later change, so the address of Review opens the same view again.
 *
 * This function is serialized into an inline script and must be self-contained.
 */
export function installPageFragment(
  first: string,
  setPrefix: string,
  messageType: string,
): void {
  if (first !== "") {
    // A page that opens with a name receives no event about it.
    window.addEventListener("hashchange", (event) => {
      if (window.location.hash === first) event.stopImmediatePropagation();
    }, {capture: true, once: true});
    window.location.hash = first;
    // The document does not have the target yet. Chromium usually looks for it
    // again before the load ends, but a new frame can have no layout then, and
    // the page stays at its start. The first animation frame has the layout.
    const showTarget = (): void => {
      if (window.location.hash !== first || window.scrollY !== 0) return;
      let name = first.slice(1);
      try {
        name = decodeURIComponent(name);
      } catch {
        // A name with a "%" that encodes nothing is used as it is.
      }
      document.getElementById(name)?.scrollIntoView();
    };
    window.addEventListener("load", () => {
      window.requestAnimationFrame(showTarget);
    }, {once: true});
  }
  window.addEventListener("hashchange", () => {
    window.parent.postMessage({fragment: window.location.hash, type: messageType}, "*");
  }, {capture: true});
  window.addEventListener("message", (event: MessageEvent<unknown>) => {
    if (event.source !== window.parent) return;
    const message = String(event.data);
    if (message.startsWith(setPrefix)) window.location.hash = message.slice(setPrefix.length);
  });
}
