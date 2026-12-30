import type {AppTheme} from "./app-theme.js";
import {appThemeColors, type ThemeColors, type ThemeMode} from "./app-theme-colors.js";
import {contrastRatio, minimumTextContrast} from "./palette.js";

/** The contrast of text in the theme `contrast`: WCAG 2.2, success criterion 1.4.6. */
export const enhancedTextContrast = 7;

/** The main button has text of its own, so its edge needs only a visible difference. */
const minimumButtonContrast = 1.25;

const black = "#000000";
const white = "#ffffff";
const steps = 50;

const brandColorPattern = /^#[0-9a-f]{6}$/u;

/** Read a brand color. Null for text that is not `#rrggbb`. */
export function readBrandColor(value: string | null | undefined): string | null {
  const color = value?.trim().toLowerCase() ?? "";
  return brandColorPattern.test(color) ? color : null;
}

/** The colors that replace those of the theme when a brand color applies. */
export interface BrandColors {
  /** Links, selected items, and focus. */
  readonly accent: string;
  /** The background of the main button. */
  readonly action: string;
  readonly actionHover: string;
  /** The folded corner of a page. It is a decoration. */
  readonly fold: string;
  readonly onAction: string;
  readonly onSoft: string;
  /** The number of a comment. Its text is white in both modes. */
  readonly pin: string;
  /** The background of a selected row. */
  readonly soft: string;
}

/** The smallest contrast of text in one theme. */
export function textContrastOf(theme: AppTheme): number {
  return theme === "contrast" ? enhancedTextContrast : minimumTextContrast;
}

/**
 * Adapt a brand color to one theme and mode. The main button keeps the brand
 * color if its text is readable. A link, or a selected item, gets the nearest
 * darker or lighter color that is readable on each background of the theme.
 */
export function brandColors(brand: string, theme: AppTheme, mode: ThemeMode): BrandColors {
  const colors = appThemeColors[theme][mode];
  const minimum = textContrastOf(theme);
  const [away, towards] = mode === "light" ? [black, white] : [white, black];
  const grounds = [colors.ground, colors.canvas, colors.field, colors.raised];
  const accent = nearest(brand, away, (color) => readable(color, grounds, minimum));
  const soft = softOf(brand, colors, minimum, mode);
  const action = nearest(brand, away, (color) =>
    contrastRatio(color, colors.ground) >= minimumButtonContrast &&
    contrastRatio(color, colors.canvas) >= minimumButtonContrast &&
    contrastRatio(color, textOn(color)) >= minimum
  );
  const onAction = textOn(action);
  return {
    accent,
    action,
    actionHover: mix(action, onAction === black ? white : black, 0.14),
    fold: mix(accent, towards, 0.35),
    onAction,
    onSoft: nearest(accent, away, (color) => readable(color, [soft], minimum)),
    pin: nearest(brand, black, (color) => contrastRatio(color, white) >= minimum),
    soft,
  };
}

/** The strongest tint of the ground on which the text of the theme stays readable. */
function softOf(
  brand: string,
  {ground, muted, subtle, text}: ThemeColors,
  minimum: number,
  mode: ThemeMode,
): string {
  const strongest = mode === "light" ? 0.16 : 0.24;
  return nearest(mix(ground, brand, strongest), ground, (color) =>
    [text, subtle, muted].every((ink) => contrastRatio(ink, color) >= minimum)
  );
}

/** Move a color to a target only as far as the condition needs. */
function nearest(
  color: string,
  target: string,
  accepts: (candidate: string) => boolean,
): string {
  for (let step = 0; step < steps; step += 1) {
    const candidate = mix(color, target, step / steps);
    if (accepts(candidate)) return candidate;
  }
  return target;
}

function readable(color: string, grounds: readonly string[], minimum: number): boolean {
  return grounds.every((ground) => contrastRatio(color, ground) >= minimum);
}

/** Black or white, the one with more contrast. */
function textOn(color: string): string {
  return contrastRatio(color, white) >= contrastRatio(color, black) ? white : black;
}

/** Mix two colors. The share is the part of the second one, from 0 to 1. */
function mix(first: string, second: string, share: number): string {
  const channels = [1, 3, 5].map((start) => {
    const [from, to] = [channel(first, start), channel(second, start)];
    return Math.round(from + (to - from) * share).toString(16).padStart(2, "0");
  });
  return `#${channels.join("")}`;
}

function channel(color: string, start: number): number {
  return Number.parseInt(color.slice(start, start + 2), 16);
}
