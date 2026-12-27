/** The message with which a page reports an error of its code or its files. */
export const pageErrorMessageType = "as-page-error";

/**
 * Run inside the artifact's srcdoc sandbox, before the code of the page. The
 * browser shows the errors of a page only in its developer tools. This script
 * reports them, so the owner and the agent can read them.
 *
 * This function is serialized into an inline script and must be self-contained.
 */
export function installPageErrors(messageType: string): void {
  /** A page can repeat an error without end. */
  const maximumReports = 200;
  const maximumLength = 2_000;
  let reports = 0;
  const report = (kind: string, message: string, source: string, line: number): void => {
    // The browser sends this event in pages without a defect.
    if (reports >= maximumReports || message.startsWith("ResizeObserver loop")) return;
    reports += 1;
    window.parent.postMessage({
      kind,
      line,
      message: message.slice(0, maximumLength),
      source: source.slice(0, maximumLength),
      type: messageType,
    }, "*");
  };
  window.addEventListener("error", (event) => {
    // The browser uses the same event for a file that did not load.
    const element = event.target;
    if (element instanceof Element) {
      const address = element.getAttribute("src") ?? element.getAttribute("href") ?? "";
      report("resource", `The file of <${element.localName}> did not load.`, address, 0);
    } else {
      report("script", event.message, event.filename, event.lineno);
    }
  }, {capture: true});
  window.addEventListener("unhandledrejection", (event) => {
    report("script", `Unhandled rejection: ${String(event.reason)}`, "", 0);
  }, {capture: true});
  document.addEventListener("securitypolicyviolation", (event) => {
    report(
      "blocked",
      `Review blocks this address (${event.effectiveDirective}).`,
      event.blockedURI,
      event.lineNumber,
    );
  }, {capture: true});
}

/**
 * Find a line of the document that Review renders in the file of the version.
 * Review adds scripts to the document, so the two numbers are different.
 * Returns null for a line that the file does not contain exactly one time.
 */
export function lineInFile(rendered: string, file: string, line: number): number | null {
  const text = rendered.split(/\r?\n/u)[line - 1] ?? "";
  if (text.trim() === "") return null;
  const lines = file.split(/\r?\n/u);
  const index = lines.indexOf(text);
  return index >= 0 && index === lines.lastIndexOf(text) ? index + 1 : null;
}
