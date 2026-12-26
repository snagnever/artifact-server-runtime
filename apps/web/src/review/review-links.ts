import type {PageConfirmations} from "@/page-runtime/confirmations";
import {isOpenableUrl, type ReviewLink} from "@/review-frame/protocol";

/** Open the address in a new tab, which cannot reach Review. */
export function openAddress(address: URL): void {
  window.open(address.href, "_blank", "noopener,noreferrer");
}

/** Open a link to another site that a document without stored data reports. */
export function openExternalLink(link: ReviewLink): void {
  const address = clickedAddress(link);
  if (address !== null) openAddress(address);
}

/**
 * Show the address to the person before it opens. A page with a declaration
 * can read stored documents, and its address could carry them to another site.
 */
export function confirmExternalLink(link: ReviewLink, confirmations: PageConfirmations): void {
  const address = clickedAddress(link);
  if (address === null) return;
  // The page gets no answer, because only a click started the question.
  void confirmations.confirm("links", {address, kind: "link"}).catch(() => undefined);
}

/**
 * Read the address of a link to another site. The document chooses when to
 * report a link, so nothing opens without a recent click of the person.
 */
function clickedAddress(link: ReviewLink): URL | null {
  if (!navigator.userActivation.isActive) return null;
  return link.kind === "external" && isOpenableUrl(link.href) ? new URL(link.href) : null;
}
