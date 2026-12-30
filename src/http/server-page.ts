import {originalAppTheme} from "../core/app-theme.js";
import {appThemeColors, type ThemeMode} from "../core/app-theme-colors.js";
import type {Appearance} from "../core/appearance.js";
import {brandColors} from "../core/brand-color.js";

/**
 * Self-contained styles mirroring the application's sign-in gate (`.as-gate`
 * in apps/web/src/review/review.css) with its theme tokens resolved, so a
 * page of the server matches the gate of a person without a session without loading
 * application assets.
 */
const pageStyles = [
  ":root{color-scheme:dark;--canvas:#191816;--text:#f3f3f4;--subtle:#c2c2c7;--border:#373531;--iris:#b7afff;--action:#b7afff;--on-action:#1b1540}",
  "@media (prefers-color-scheme:light){:root{color-scheme:light;--canvas:#fbfaf7;--text:#1b1b1e;--subtle:#55555b;--border:#e7e4de;--iris:#4936c3;--action:#4936c3;--on-action:#fff}}",
  "*{box-sizing:border-box}",
  "body{margin:0;background:var(--canvas);color:var(--text);font-family:ui-sans-serif,system-ui,sans-serif;-webkit-font-smoothing:antialiased}",
  "main{align-items:center;display:flex;justify-content:center;min-height:100dvh;padding:1rem}",
  "section{background:var(--canvas);border:1px solid var(--border);border-radius:0.75rem;max-width:28rem;padding:2rem;width:100%}",
  ".brand{color:var(--iris);display:block;height:1.5rem;margin:0 0 1.25rem;width:auto}",
  ".brand .name{fill:var(--text)}",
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

/**
 * The logo above the title of a page. The name is an outline, because the page
 * loads no font. The mark is the one of `artifact-mark.tsx`.
 */
export const serverPageBrand = [
  '<svg aria-label="Artifact Lib" class="brand" fill="currentColor" role="img" viewBox="0 0 130.6 24">',
  '<path d="M12 1.5a9 9 0 0 0-9 9v11a1 1 0 0 0 1 1h3.7a1 1 0 0 0 .8-.4l3.5-4.9v-3.7H9.8a.8.8 0 0 1-.8-.8V10a3 3 0 0 1 3-3Z"/>',
  '<path d="M12 1.5h2.4a1 1 0 0 1 .7.3l5.6 5.6a1 1 0 0 1 .3.7v13.4a1 1 0 0 1-1 1h-3.7a1 1 0 0 1-.8-.4L12 17.2v-3.7h2.2a.8.8 0 0 0 .8-.8V10a3 3 0 0 0-3-3Z" opacity="0.72"/>',
  '<path class="name" d="M30.16 18.8 35.56 5.2H38.17L43.57 18.8H40.97L39.72 15.63H34.01L32.77 18.8ZM34.83 13.46H38.9L36.87 8.27ZM44.78 18.8V9.09H47.14V10.86Q47.74 9.94 48.66 9.49Q49.59 9.05 50.58 9.05V11.33Q49.7 11.33 48.91 11.56Q48.12 11.79 47.63 12.3Q47.14 12.82 47.14 13.65V18.8ZM56.23 19.03Q54.65 19.03 53.83 18.25Q53.02 17.46 53.02 16.01V11.1H51.43V9.09H53.02V6.05H55.38V9.09H57.91V11.1H55.38V15.52Q55.38 16.18 55.68 16.51Q55.98 16.84 56.55 16.84Q56.75 16.84 56.97 16.76Q57.2 16.68 57.48 16.49L58.33 18.28Q57.84 18.63 57.3 18.83Q56.76 19.03 56.23 19.03ZM60.03 18.8V9.09H62.4V18.8ZM61.22 7.38Q60.67 7.38 60.26 6.97Q59.84 6.55 59.84 6Q59.84 5.43 60.26 5.03Q60.67 4.63 61.22 4.63Q61.79 4.63 62.2 5.03Q62.6 5.43 62.6 6Q62.6 6.55 62.2 6.97Q61.79 7.38 61.22 7.38ZM65.72 18.8V11H64.07V9.09H65.72V8.09Q65.72 6.53 66.5 5.69Q67.28 4.85 68.88 4.85Q69.41 4.85 70.01 5.03Q70.62 5.21 71.14 5.48L70.26 7.21Q69.93 7.04 69.66 6.96Q69.39 6.89 69.18 6.89Q68.62 6.89 68.36 7.26Q68.09 7.63 68.09 8.45V9.09H70.56V11H68.09V18.8ZM75.11 19.03Q73.37 19.03 72.41 18.25Q71.44 17.48 71.44 16.06Q71.44 14.52 72.47 13.73Q73.5 12.95 75.36 12.95H77.74Q77.61 11.96 77.15 11.44Q76.69 10.92 75.82 10.92Q75.16 10.92 74.65 11.2Q74.13 11.49 73.77 12.08L71.69 11.34Q71.98 10.71 72.5 10.14Q73.03 9.57 73.84 9.21Q74.66 8.85 75.82 8.85Q77.27 8.85 78.24 9.41Q79.2 9.97 79.67 10.99Q80.14 12.02 80.12 13.44L80.07 18.8H77.87L77.82 17.64Q77.44 18.31 76.76 18.67Q76.08 19.03 75.11 19.03ZM75.47 17.05Q76.13 17.05 76.66 16.74Q77.19 16.44 77.49 15.93Q77.79 15.43 77.79 14.84V14.73H76.15Q74.87 14.73 74.36 15.06Q73.86 15.39 73.86 15.99Q73.86 16.49 74.28 16.77Q74.71 17.05 75.47 17.05ZM86.72 19.03Q85.23 19.03 84.06 18.38Q82.9 17.73 82.24 16.58Q81.59 15.43 81.59 13.94Q81.59 12.45 82.24 11.3Q82.89 10.15 84.04 9.5Q85.2 8.85 86.69 8.85Q88.15 8.85 89.32 9.56Q90.5 10.27 91.07 11.57L88.85 12.4Q88.56 11.79 87.95 11.43Q87.35 11.07 86.59 11.07Q85.83 11.07 85.25 11.44Q84.66 11.8 84.33 12.45Q84 13.1 84 13.94Q84 14.79 84.34 15.43Q84.67 16.07 85.27 16.44Q85.87 16.81 86.62 16.81Q87.38 16.81 87.99 16.42Q88.6 16.04 88.89 15.37L91.11 16.19Q90.55 17.54 89.37 18.29Q88.19 19.03 86.72 19.03ZM96.53 19.03Q94.95 19.03 94.13 18.25Q93.31 17.46 93.31 16.01V11.1H91.72V9.09H93.31V6.05H95.68V9.09H98.21V11.1H95.68V15.52Q95.68 16.18 95.97 16.51Q96.27 16.84 96.85 16.84Q97.04 16.84 97.27 16.76Q97.5 16.68 97.77 16.49L98.62 18.28Q98.14 18.63 97.6 18.83Q97.06 19.03 96.53 19.03ZM105.12 18.8V5.2H107.57V16.55H113.65V18.8ZM115.13 18.8V9.09H117.5V18.8ZM116.32 7.38Q115.77 7.38 115.36 6.97Q114.94 6.55 114.94 6Q114.94 5.43 115.36 5.03Q115.77 4.63 116.32 4.63Q116.89 4.63 117.3 5.03Q117.7 5.43 117.7 6Q117.7 6.55 117.3 6.97Q116.89 7.38 116.32 7.38ZM125.21 19.03Q124.22 19.03 123.45 18.6Q122.69 18.16 122.18 17.37L122.1 18.8H119.85V5.2H122.21V10.46Q122.72 9.69 123.47 9.27Q124.23 8.85 125.21 8.85Q126.55 8.85 127.53 9.48Q128.52 10.1 129.06 11.25Q129.6 12.39 129.6 13.94Q129.6 15.48 129.06 16.63Q128.52 17.78 127.53 18.41Q126.55 19.03 125.21 19.03ZM124.62 16.86Q125.36 16.86 125.93 16.49Q126.49 16.11 126.83 15.46Q127.16 14.8 127.16 13.94Q127.16 13.09 126.84 12.43Q126.52 11.77 125.95 11.4Q125.38 11.03 124.64 11.03Q123.93 11.03 123.38 11.4Q122.83 11.77 122.52 12.43Q122.21 13.09 122.21 13.94Q122.21 14.8 122.52 15.46Q122.83 16.12 123.37 16.49Q123.92 16.86 124.62 16.86Z"/>',
  "</svg>",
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
