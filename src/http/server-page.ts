import {originalAppTheme} from "../core/app-theme.js";
import {appThemeColors, type ThemeMode} from "../core/app-theme-colors.js";
import type {Appearance} from "../core/appearance.js";
import {brandColors} from "../core/brand-color.js";

/**
 * Self-contained styles mirroring the application's sign-in gate (`.as-gate`
 * in apps/web/src/review/review.css) with its theme tokens resolved, so a
 * page of the server matches the "Sign in required" gate without loading
 * application assets.
 */
const pageStyles = [
  ":root{color-scheme:dark;--canvas:#191816;--text:#f3f3f4;--subtle:#c2c2c7;--border:#373531;--iris:#b7afff;--action:#b7afff;--on-action:#1b1540}",
  "@media (prefers-color-scheme:light){:root{color-scheme:light;--canvas:#fbfaf7;--text:#1b1b1e;--subtle:#55555b;--border:#e7e4de;--iris:#4936c3;--action:#4936c3;--on-action:#fff}}",
  "*{box-sizing:border-box}",
  "body{margin:0;background:var(--canvas);color:var(--text);font-family:ui-sans-serif,system-ui,sans-serif;-webkit-font-smoothing:antialiased}",
  "main{align-items:center;display:flex;justify-content:center;min-height:100dvh;padding:1rem}",
  "section{background:var(--canvas);border:1px solid var(--border);border-radius:0.75rem;max-width:28rem;padding:2rem;width:100%}",
  ".mark{align-items:center;background:var(--action);color:var(--on-action);display:flex;font-family:ui-monospace,monospace;font-weight:600;height:2.5rem;justify-content:center;width:2.5rem}",
  ".eyebrow{color:var(--iris);font-family:ui-monospace,monospace;font-size:0.7rem;letter-spacing:0.08em;margin:1.25rem 0 0;text-transform:uppercase}",
  "h1{font-size:1.4rem;margin:0.55rem 0 0}",
  "small{color:var(--subtle);display:block;font-size:0.82rem;line-height:1.5;margin:0.55rem 0 0}",
  "small:last-of-type{margin-bottom:1.25rem}",
  "strong{color:var(--text);font-weight:600;overflow-wrap:anywhere}",
  ".button{align-items:center;background:var(--action);color:var(--on-action);border-radius:0.5rem;display:inline-flex;font-size:0.875rem;font-weight:600;justify-content:center;min-height:2.15rem;padding:0.35rem 0.7rem;text-decoration:none}",
  ".button:focus-visible{outline:2px solid var(--iris);outline-offset:2px}",
].join("");

/**
 * Give a page the colors and the shape of a theme. The page has no script and
 * loads no font, so only the fonts of the device apply.
 */
export function withAppearance(html: string, {color, theme}: Appearance): string {
  if (color === null && theme === originalAppTheme) return html;
  const variables = (mode: ThemeMode): string => {
    const colors = appThemeColors[theme][mode];
    const {accent, action, onAction} = color === null
      ? colors
      : brandColors(color, theme, mode);
    return [
      `color-scheme:${mode}`,
      `--canvas:${colors.canvas}`,
      `--text:${colors.text}`,
      `--subtle:${colors.subtle}`,
      `--border:${colors.border}`,
      `--iris:${accent}`,
      `--action:${action}`,
      `--on-action:${onAction}`,
    ].join(";");
  };
  const styles = `:root{${variables("dark")}}` +
    `@media (prefers-color-scheme:light){:root{${variables("light")}}}`;
  return html.replace("</style>", () => `${styles}</style>`);
}

/** The mark and the product name above the title of a page. */
export const serverPageBrand = [
  '<span aria-hidden="true" class="mark">A</span>',
  '<p class="eyebrow">Artifact Lib</p>',
].join("");

/** One complete document that loads nothing else. The content is safe HTML. */
export function serverPageHtml(page: {
  readonly content: readonly string[];
  /** Styles that only this page needs. */
  readonly styles?: string;
  readonly tag: string;
  readonly title: string;
}): string {
  return [
    "<!doctype html>",
    `<html lang="${page.tag}">`,
    "<head>",
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    '<meta name="robots" content="noindex, nofollow">',
    `<title>${page.title} · Artifact Lib</title>`,
    `<style>${pageStyles}${page.styles ?? ""}</style>`,
    "</head>",
    "<body>",
    "<main>",
    ...page.content,
    "</main>",
    "</body>",
    "</html>",
  ].join("");
}

/**
 * The first language of the browser that the page has, or English. Browsers
 * send their languages in the order that the person prefers.
 */
export function textsForBrowser<Texts>(
  translations: ReadonlyMap<string, Texts>,
  english: Texts,
  acceptLanguage: string | undefined,
): Texts {
  for (const range of (acceptLanguage ?? "").split(",")) {
    const language = range.trim().split(/[-;]/u, 1)[0]?.toLowerCase() ?? "";
    const texts = translations.get(language);
    if (texts !== undefined) return texts;
  }
  return english;
}

/** Write a value as text or as a quoted attribute of a page. */
export function escapeHtml(value: string): string {
  return value.replace(/["&'<>]/gu, htmlEntity);
}

function htmlEntity(character: string): string {
  switch (character) {
    case '"':
      return "&quot;";
    case "&":
      return "&amp;";
    case "'":
      return "&#39;";
    case "<":
      return "&lt;";
    default:
      return "&gt;";
  }
}
