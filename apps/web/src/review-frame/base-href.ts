import pageRuntime from "virtual:page-runtime";

import pageKit from "../../public/page-kit/1.css?raw";

import { connectionKeyMetaName } from "@/page-runtime/protocol";

import {installBrowserFunctions} from "./browser-functions.ts";
import {installExternalLinks} from "./external-links.ts";
import { installFragmentLinks } from "./fragment-links.ts";
import {installPageErrors, pageErrorMessageType} from "./page-errors.ts";
import {installPageFields, readFieldsMessageType} from "./page-fields.ts";
import {fragmentMessageType, installPageFragment, setFragmentPrefix} from "./page-fragment.ts";
import {keyboardPassagesScript} from "./page-keyboard-passages.ts";
import {markPlaceScript} from "./page-mark-place.ts";
import {pageScrollScript} from "./page-scroll.ts";
import {installPageTheme, type PageTheme, setThemePrefix} from "./page-theme.ts";
import type {TypedField} from "./protocol.ts";

/**
 * Multi-file artifacts reference their sub-resources relatively. The viewer
 * renders the entry document from a `srcdoc` sandbox, whose base URL is the
 * frame's own document, so those references would resolve against this
 * application. When the host knows a content-domain base for the version it
 * passes it here and the tag is spliced in as the first child of `<head>`,
 * where the first `<base>` in document order wins.
 */
const absoluteHttpUrl = /^https?:\/\/[^\s"'<>]+$/u;
const doctypeTag = /<!doctype\b[^>]*>/iu;
/** Where every content host delivers the page runtime. */
const pageRuntimePath = "/.artifactserver/runtime.js";
/** Where every content host delivers the base style sheet of the page guides. */
const pageKitPath = "/.artifactserver/kit/1.css";
const resourceUrlAttributes = [
  ["[src]", "src"],
  ["link[href]", "href"],
  ["[poster]", "poster"],
  ["object[data]", "data"],
] as const;

/**
 * Return `html` with a `<base href>` in place, or unchanged when it cannot be.
 * A connection key lets the page script connect to Review.
 */
export function withBaseHref(
  html: string,
  baseHref: string | null,
  connectionKey: string | null,
  typedFields: readonly TypedField[] = [],
  fragment = "",
  theme: PageTheme = "auto",
): string {
  if (baseHref === null || !absoluteHttpUrl.test(baseHref)) return html;
  return withResolvedDocumentResources(html, baseHref, connectionKey, typedFields, fragment, theme);
}

/**
 * Resolve parser-fetched resources before `srcdoc` navigation starts.
 *
 * Firefox can begin an image request against the frame document before a
 * dynamically supplied base URL settles, then retain the failed image even
 * after it retries the correct URL. Parsing here does not execute or fetch
 * anything. It makes eager resource attributes absolute up front, while the
 * base element still governs CSS, modules, runtime fetches, and navigation.
 */
function withResolvedDocumentResources(
  html: string,
  baseHref: string,
  connectionKey: string | null,
  typedFields: readonly TypedField[],
  fragment: string,
  theme: PageTheme,
): string {
  const parsed = new DOMParser().parseFromString(html, "text/html");
  const base = parsed.createElement("base");
  base.href = baseHref;
  parsed.head.prepend(base);
  if (connectionKey !== null) {
    // The page script reads the first element with this name.
    const meta = parsed.createElement("meta");
    meta.name = connectionKeyMetaName;
    meta.content = connectionKey;
    parsed.head.prepend(meta);
  }
  for (const [selector, attribute] of resourceUrlAttributes) {
    for (const element of parsed.querySelectorAll(selector)) {
      const value = element.getAttribute(attribute);
      if (value === null || value.trim() === "") continue;
      try {
        element.setAttribute(attribute, new URL(value, baseHref).toString());
      } catch {
        // Leave invalid authored URLs intact so the browser reports them in
        // the artifact instead of turning Review into an HTML validator.
      }
    }
  }
  // The theme script can read the style sheets of the version only with CORS.
  // The content host permits it for each file.
  for (const link of parsed.querySelectorAll<HTMLLinkElement>('link[rel~="stylesheet" i][href]')) {
    if (link.href.startsWith(`${new URL(baseHref).origin}/`)) link.crossOrigin = "anonymous";
  }
  embedServerFiles(parsed, baseHref);
  showScriptErrors(parsed, baseHref);
  for (const code of [
    `(${installFragmentLinks.toString()})();`,
    `(${installExternalLinks.toString()})();`,
    `(${installPageFields.toString()})(${scriptValue(readFieldsMessageType)}, ${scriptValue(typedFields)});`,
  ]) {
    const script = parsed.createElement("script");
    script.textContent = code;
    parsed.body.append(script);
  }
  // The code of the page finds these functions from its first line.
  const functions = parsed.createElement("script");
  functions.textContent = `(${installPageErrors.toString()})(${scriptValue(pageErrorMessageType)});
(${installBrowserFunctions.toString()})();
(${installPageFragment.toString()})(${
    [fragment, setFragmentPrefix, fragmentMessageType].map(scriptValue).join(", ")
  });
(${installPageTheme.toString()})(${scriptValue(theme)}, ${scriptValue(setThemePrefix)});
${pageScrollScript()}
${markPlaceScript()}
${keyboardPassagesScript()}`;
  parsed.head.prepend(functions);
  const doctype = doctypeTag.exec(html)?.[0] ?? "";
  return `${doctype}${parsed.documentElement.outerHTML}`;
}

/** Write a value in a script. Its text must not end the script element. */
function scriptValue(value: string | readonly TypedField[]): string {
  return JSON.stringify(value).replaceAll("<", String.raw`\u003c`);
}

/**
 * Put the page runtime and the base style sheet in the elements that name their
 * addresses.
 *
 * The built-in browser of Claude Desktop cancels each request that an opaque
 * frame sends to the local computer. A page there got no script, so it had no
 * documents. The addresses keep the files of the server for a page that Review
 * does not mount, and for the two pages that need a file: one with its own
 * content policy, which can refuse inline code, and one that waits for the
 * `load` event of the element.
 */
function embedServerFiles(parsed: Document, baseHref: string): void {
  if (parsed.querySelector('meta[http-equiv="content-security-policy" i]') !== null) return;
  const address = new URL(pageRuntimePath, baseHref).href;
  for (const script of parsed.querySelectorAll("script[src]:not([onload])")) {
    if (script.getAttribute("src") !== address) continue;
    script.removeAttribute("src");
    script.textContent = pageRuntime;
  }
  const kitAddress = new URL(pageKitPath, baseHref).href;
  for (const link of parsed.querySelectorAll<HTMLLinkElement>(
    'link[rel="stylesheet" i][href]:not([onload], [media], [disabled])',
  )) {
    if (link.getAttribute("href") !== kitAddress) continue;
    const style = parsed.createElement("style");
    style.textContent = pageKit;
    link.replaceWith(style);
  }
}

/**
 * The browser hides the text of an error in a script of another origin, unless
 * the page loads the script with CORS. The content host permits this for the
 * files of the version.
 */
function showScriptErrors(parsed: Document, baseHref: string): void {
  const {origin} = new URL(baseHref);
  for (const script of parsed.querySelectorAll<HTMLScriptElement>("script[src]:not([crossorigin])")) {
    if (URL.canParse(script.src) && new URL(script.src).origin === origin) {
      script.crossOrigin = "anonymous";
    }
  }
}
