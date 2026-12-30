/** The themes that the build has. Each name also has its styles in `apps/web`. */
export const appThemes = [
  "original",
  "terracotta",
  "graphite",
  "tide",
  "forest",
  "editorial",
  "terminal",
  "contrast",
] as const;

/**
 * How the screens of the application look: colors, letters, and shape. Light and
 * dark are not themes. They are the mode, which each person chooses.
 */
export type AppTheme = (typeof appThemes)[number];

/** The theme of a server without a choice. */
export const originalAppTheme: AppTheme = "original";

/** Read a stored or configured name. Null for a name that this build does not have. */
export function readAppTheme(name: string | null | undefined): AppTheme | null {
  return appThemes.find((theme) => theme === name) ?? null;
}
