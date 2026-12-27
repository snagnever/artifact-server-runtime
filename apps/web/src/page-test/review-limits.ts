/*
 * What a page cannot do in Review. The page of a test opens at a normal
 * address, where these functions work, so a mistake would appear only after the
 * publication.
 */

import {
  pageFontHosts,
  pageScriptHosts,
  pageStyleHosts,
} from "../../../../src/core/page-resource-hosts.js";

/** What the policy of a page with a declaration permits. */
const contentPolicy = [
  "default-src 'none'",
  `script-src 'self' 'unsafe-inline' ${pageScriptHosts.join(" ")}`,
  `style-src 'self' 'unsafe-inline' ${pageStyleHosts.join(" ")}`,
  "img-src 'self' data: blob:",
  `font-src 'self' data: blob: ${pageFontHosts.join(" ")}`,
  "media-src 'self' data: blob:",
  // The test keeps an uploaded file at a `blob:` address.
  "connect-src 'self' blob:",
  "frame-src 'self'",
].join("; ");

/** Block the resources that the server also blocks. */
export function applyContentPolicy(): void {
  const policy = document.createElement("meta");
  policy.httpEquiv = "Content-Security-Policy";
  policy.content = contentPolicy;
  document.head.prepend(policy);
}

/** Remove the functions that do not work in the frame of Review. */
export function applyReviewLimits(): void {
  for (const name of ["localStorage", "sessionStorage", "indexedDB"] as const) {
    Object.defineProperty(window, name, {
      configurable: true,
      get: () => {
        throw blocked(name, "Use the runtime of the server to keep data.");
      },
    });
  }
  Object.defineProperty(document, "cookie", {
    configurable: true,
    get: () => {
      throw blocked("document.cookie", "Use the runtime of the server to keep data.");
    },
    set: () => {
      throw blocked("document.cookie", "Use the runtime of the server to keep data.");
    },
  });
  window.alert = () => reportDialog("alert");
  window.confirm = () => {
    reportDialog("confirm");
    return false;
  };
  window.prompt = () => {
    reportDialog("prompt");
    return null;
  };
  // The first listener of the window runs before each listener of the page.
  window.addEventListener("submit", (event) => {
    event.preventDefault();
    event.stopImmediatePropagation();
    reportForm();
  }, {capture: true});
  HTMLFormElement.prototype.submit = reportForm;
}

function blocked(name: string, advice: string): DOMException {
  console.error(`Page test: ${name} does not work in Review. ${advice}`);
  return new DOMException(`${name} does not work in Review.`, "SecurityError");
}

function reportForm(): void {
  console.error(
    "Page test: a form is not submitted in Review, and its submit event does not occur. Use the click event of a button with type=button.",
  );
}

function reportDialog(name: string): void {
  console.error(
    `Page test: ${name} does not work in Review. Show a <dialog> or a message in the page.`,
  );
}
