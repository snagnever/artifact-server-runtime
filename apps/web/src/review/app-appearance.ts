import {useSyncExternalStore} from "react";
import {z} from "zod";

import {api} from "@/api/client";
import {type AppearanceSettings, appearanceSchema} from "@/api/appearance";

import {baseAppTheme} from "../../../../src/core/app-theme.js";
import {type ThemeMode, themeModes} from "../../../../src/core/app-theme-colors.js";
import {type Appearance, builtInAppearance} from "../../../../src/core/appearance.js";
import {brandColors, type BrandColors} from "../../../../src/core/brand-color.js";
import {reviewIsDark, subscribeToReviewTheme} from "./review-theme.ts";

/*
 * The look that an administrator chose for everyone: the theme, the brand color,
 * and the logo. The browser keeps the last one, so the next visit starts with it.
 */

const storageKey = "artifact-app-appearance";

/** The longest time that a first visit waits for the look before it shows a screen. */
const firstVisitMilliseconds = 500;

/** A logo that is wider than this has a name in it, and does not fit in a square. */
const widestSquareRatio = 1.6;

/** The names of the styles that a brand color replaces. */
const brandStyles = [
  {color: "accent", style: "--as-iris"},
  {color: "action", style: "--as-action"},
  {color: "actionHover", style: "--as-action-hover"},
  {color: "fold", style: "--as-iris-fold"},
  {color: "onAction", style: "--as-on-action"},
  {color: "onSoft", style: "--as-on-iris-soft"},
  {color: "pin", style: "--as-pin"},
  {color: "soft", style: "--as-iris-soft"},
] as const satisfies readonly {
  readonly color: keyof BrandColors;
  readonly style: string;
}[];

const storedSchema = z.object({
  appearance: appearanceSchema,
  /** The width of each logo for one unit of height, by its address. */
  ratios: z.record(z.string(), z.number()),
});
type Stored = z.infer<typeof storedSchema>;

/** The image that replaces the mark of Artifact Lib. */
export interface AppLogoImage {
  /** The image has a name in it, so no text goes beside it. */
  readonly wide: boolean;
  readonly url: string;
}

/** The logo of each mode, or null for the mark of Artifact Lib. */
interface ShownLogos {
  dark: AppLogoImage | null;
  light: AppLogoImage | null;
}

const listeners = new Set<() => void>();
let current: Stored | null = null;
/** The look that an administrator tries before they save it. */
let preview: Appearance | null = null;
let currentMode: ThemeMode = "light";
/** Each image keeps its identity while it does not change. */
const shownLogos: ShownLogos = {dark: null, light: null};

/** Apply the look before the first component renders. */
export async function startAppearance(): Promise<void> {
  current = readStored(readStorage());
  applyAppearance();
  subscribeToReviewTheme(applyAppearance);
  // Another tab got a new look. A null key means a cleared storage.
  window.addEventListener("storage", (event) => {
    if (event.key !== storageKey && event.key !== null) return;
    current = readStored(event.newValue);
    applyAppearance();
  });
  const loading = loadAppearance();
  if (current !== null) return;
  await Promise.race([
    loading,
    new Promise<void>((resolve) => { window.setTimeout(resolve, firstVisitMilliseconds); }),
  ]);
}

async function loadAppearance(): Promise<void> {
  try {
    await showSavedAppearance(await api.appearance());
  } catch {
    // The last look stays when the server does not answer.
  }
}

/** Show a look that the server saved, and keep it for the next visit. */
export async function showSavedAppearance(appearance: AppearanceSettings): Promise<void> {
  const addresses = Object.values(appearance.logos).filter((address) => address !== null);
  const ratios = Object.fromEntries(await Promise.all(addresses.map(async (address) =>
    [address, current?.ratios[address] ?? await imageRatio(address)] as const
  )));
  current = {appearance, ratios};
  writeStorage(current);
  applyAppearance();
}

/** Show a look only in this tab. Null shows the saved look again. */
export function previewAppearance(look: Appearance | null): void {
  preview = look;
  applyAppearance();
}

function applyAppearance(): void {
  const mode: ThemeMode = reviewIsDark() ? "dark" : "light";
  const {color, theme} = preview ?? current?.appearance ?? builtInAppearance;
  const root = document.documentElement;
  if (theme === baseAppTheme) delete root.dataset["appTheme"];
  else root.dataset["appTheme"] = theme;
  const brand = color === null ? null : brandColors(color, theme, mode);
  for (const {color: name, style} of brandStyles) {
    if (brand === null) root.style.removeProperty(style);
    else root.style.setProperty(style, brand[name]);
  }
  currentMode = mode;
  for (const each of themeModes) {
    const next = logoOf(each);
    if (next?.url !== shownLogos[each]?.url || next?.wide !== shownLogos[each]?.wide) shownLogos[each] = next;
  }
  for (const listener of listeners) listener();
}

/** One logo is sufficient: without a logo for a mode, the other one applies. */
function logoOf(mode: ThemeMode): AppLogoImage | null {
  if (current === null) return null;
  const {appearance: {logos}, ratios} = current;
  const url = logos[mode] ?? logos[mode === "dark" ? "light" : "dark"];
  return url === null ? null : {url, wide: (ratios[url] ?? 1) > widestSquareRatio};
}

async function imageRatio(address: string): Promise<number> {
  const image = new Image();
  image.src = address;
  try {
    await image.decode();
  } catch {
    return 1;
  }
  return image.naturalHeight === 0 ? 1 : image.naturalWidth / image.naturalHeight;
}

function readStorage(): string | null {
  try {
    return window.localStorage.getItem(storageKey);
  } catch {
    return null;
  }
}

function readStored(text: string | null): Stored | null {
  if (text === null) return null;
  try {
    return storedSchema.parse(JSON.parse(text));
  } catch {
    // An earlier version of Review wrote another form.
    return null;
  }
}

/** The look of a server without a choice needs no copy. */
function writeStorage(stored: Stored): void {
  const {color, logos, theme} = stored.appearance;
  const isBuiltIn = theme === builtInAppearance.theme && color === null &&
    logos.dark === null && logos.light === null;
  try {
    if (isBuiltIn) window.localStorage.removeItem(storageKey);
    else window.localStorage.setItem(storageKey, JSON.stringify(stored));
  } catch {
    // The look stays in this tab when browser storage is unavailable.
  }
}

/** Call the listener after each change of the look. */
export function subscribeToAppearance(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** The logo of one mode, or null for the mark of Artifact Lib. The usual mode is the current one. */
export function useAppLogo(mode?: ThemeMode): AppLogoImage | null {
  return useSyncExternalStore(subscribeToAppearance, () => shownLogos[mode ?? currentMode]);
}
