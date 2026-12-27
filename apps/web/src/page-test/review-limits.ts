import {installBrowserFunctions} from "../review-frame/browser-functions.ts";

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
  // This listener runs before those of the replacements, so a form acts here as
  // in Review, where the browser does not submit it.
  window.addEventListener("submit", (event) => {
    if (!event.isTrusted) return;
    event.preventDefault();
    event.stopImmediatePropagation();
  }, {capture: true});
  installBrowserFunctions();
  for (const name of ["localStorage", "sessionStorage"] as const) {
    const storage = window[name];
    let reported = false;
    Object.defineProperty(window, name, {
      configurable: true,
      get: () => {
        if (!reported) {
          console.warn(
            `Page test: ${name} keeps its values only until the page closes. Use the runtime of the server to keep data.`,
          );
        }
        reported = true;
        return storage;
      },
    });
  }
  Object.defineProperty(window, "indexedDB", {
    configurable: true,
    get: () => {
      throw blocked("indexedDB", "Use the runtime of the server to keep data.");
    },
  });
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
  HTMLFormElement.prototype.submit = reportForm;
}

function blocked(name: string, advice: string): DOMException {
  console.error(`Page test: ${name} does not work in Review. ${advice}`);
  return new DOMException(`${name} does not work in Review.`, "SecurityError");
}

function reportForm(): void {
  console.error(
    "Page test: a form does not send its data in Review, and form.submit() does nothing. Use the submit event.",
  );
}

function reportDialog(name: string): void {
  console.error(
    `Page test: ${name} does not work in Review. Show a <dialog> or a message in the page.`,
  );
}
