/**
 * Run inside the artifact's srcdoc sandbox. The sandbox cannot open a tab, and
 * the policy of the frame blocks another site in place of the page. So a click
 * on a link to another site goes to the review frame, which validates the
 * address and asks Review to open it in a new tab.
 *
 * Listen after the handlers of the page, so a page that cancels a click keeps
 * it, as Annotate mode does.
 *
 * This function is serialized into an inline script and must be self-contained.
 */
export function installExternalLinks(): void {
  window.addEventListener("click", (event: MouseEvent): void => {
    if (event.defaultPrevented || event.button !== 0) return;
    const element = event.target;
    if (!(element instanceof Element)) return;
    const link = element.closest("a[href], area[href]");
    if (!(link instanceof HTMLAnchorElement || link instanceof HTMLAreaElement)) return;
    const isWeb = link.protocol === "https:" || link.protocol === "http:";
    // The other files of the artifact have the origin of the base address.
    const isOtherSite = isWeb && link.origin !== new URL(document.baseURI).origin;
    if (!isOtherSite && link.protocol !== "mailto:") return;

    event.preventDefault();
    window.parent.postMessage(
      {kind: "external", target: link.href, type: "as-document-link"},
      "*",
    );
  });
}
