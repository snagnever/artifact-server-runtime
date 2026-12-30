import {type AppTheme, appThemes, originalAppTheme, readAppTheme} from "./app-theme.js";
import type {ThemeMode} from "./app-theme-colors.js";
import {readBrandColor} from "./brand-color.js";
import {svgProblem} from "./svg-safety.js";

/** The theme and the brand color of the screens. A null color keeps the color of the theme. */
export interface Appearance {
  readonly color: string | null;
  readonly theme: AppTheme;
}

/** The appearance of a server without a configuration and without a choice. */
export const originalAppearance: Appearance = {color: null, theme: originalAppTheme};

/** What the administrators of one installation, or one workspace, chose. */
export interface ChosenAppearance {
  readonly color: string | null;
  /** The version of the logo of each mode. It changes with each new image. */
  readonly logos: Readonly<Record<ThemeMode, string | null>>;
  /** Null without a choice, or if this build does not have the chosen theme. */
  readonly theme: AppTheme | null;
}

/**
 * Apply the choice over the default of the server. The default color belongs to
 * the default theme, so it does not apply over a chosen theme.
 */
export function appliedAppearance(
  chosen: Pick<ChosenAppearance, "color" | "theme">,
  serverDefault: Appearance,
): Appearance {
  if (chosen.theme === null) {
    return {color: chosen.color ?? serverDefault.color, theme: serverDefault.theme};
  }
  return {color: chosen.color, theme: chosen.theme};
}

/** The settings of the appearance that applies where nobody chose one. */
export const appThemeField = "ARTIFACT_SERVER_THEME";
export const brandColorField = "ARTIFACT_SERVER_THEME_COLOR";

/** The part of the environment that {@link readDefaultAppearance} reads. */
export interface AppearanceEnvironment {
  readonly ARTIFACT_SERVER_THEME?: string | undefined;
  readonly ARTIFACT_SERVER_THEME_COLOR?: string | undefined;
}

/** A setting with a value that names no theme or no color. */
export interface AppearanceProblem {
  readonly field: typeof appThemeField | typeof brandColorField;
  readonly message: string;
}

/** Read the default appearance of a server, or the first problem of the settings. */
export function readDefaultAppearance(
  environment: AppearanceEnvironment,
): {readonly appearance: Appearance} | {readonly problem: AppearanceProblem} {
  const themeName = environment.ARTIFACT_SERVER_THEME ?? "";
  const colorName = environment.ARTIFACT_SERVER_THEME_COLOR ?? "";
  const theme = themeName === "" ? originalAppTheme : readAppTheme(themeName);
  if (theme === null) {
    return {problem: {
      field: appThemeField,
      message: `${appThemeField} must be one of: ${appThemes.join(", ")}.`,
    }};
  }
  const color = readBrandColor(colorName);
  if (color === null && colorName !== "") {
    return {problem: {
      field: brandColorField,
      message: `${brandColorField} must be a color such as #1a7f5a.`,
    }};
  }
  return {appearance: {color, theme}};
}

/** The largest logo in bytes. The browser makes a large picture smaller first. */
export const maximumLogoBytes = 256 * 1_024;

export const logoMediaTypes = [
  "image/svg+xml", "image/png", "image/jpeg", "image/webp",
] as const;
export type LogoMediaType = (typeof logoMediaTypes)[number];

/** The image that replaces the mark of Artifact Lib in one mode. */
export interface AppLogo {
  readonly bytes: Uint8Array;
  readonly mediaType: LogoMediaType;
}

const unsafeSvg =
  "This SVG file has a script, an external reference, or content that the server does not accept. Save it as a plain SVG or as a PNG.";

/** Read an uploaded image. The bytes decide its type, not the name or the header. */
export function readLogo(
  bytes: Uint8Array,
): {readonly logo: AppLogo} | {readonly problem: string} {
  if (bytes.byteLength === 0) return {problem: "The logo is empty."};
  if (bytes.byteLength > maximumLogoBytes) {
    return {problem: `A logo can have a maximum of ${maximumLogoBytes / 1_024} KiB.`};
  }
  const picture = pictureType(bytes);
  if (picture !== null) return {logo: {bytes, mediaType: picture}};
  if (!looksLikeSvg(bytes)) {
    return {problem: "A logo must be an SVG, PNG, JPEG, or WebP image."};
  }
  return svgProblem(bytes) === null
    ? {logo: {bytes, mediaType: "image/svg+xml"}}
    : {problem: unsafeSvg};
}

function pictureType(bytes: Uint8Array): LogoMediaType | null {
  if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return "image/png";
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) return "image/jpeg";
  const isWebp = startsWith(bytes, [0x52, 0x49, 0x46, 0x46]) &&
    startsWith(bytes.subarray(8), [0x57, 0x45, 0x42, 0x50]);
  return isWebp ? "image/webp" : null;
}

function startsWith(bytes: Uint8Array, signature: readonly number[]): boolean {
  return signature.every((byte, index) => bytes[index] === byte);
}

/** A file without markup gets the message about the types, not one about XML. */
function looksLikeSvg(bytes: Uint8Array): boolean {
  return /<(?:[A-Za-z_][\w.-]*:)?svg[\s>/]/iu.test(new TextDecoder().decode(bytes));
}

interface AppearanceChange {
  readonly changedAt: string;
  readonly principalId: string;
}

/** Values used to change the theme, the brand color, or both. */
export interface SetAppearance extends AppearanceChange {
  /** Null removes the choice. An absent field keeps it. */
  readonly color?: string | null | undefined;
  readonly theme?: AppTheme | null | undefined;
}

/** Values used to change the logo of one mode. */
export interface SetAppearanceLogo extends AppearanceChange {
  /** Null removes the logo. */
  readonly logo: (AppLogo & {readonly version: string}) | null;
  readonly mode: ThemeMode;
}

/** Persistent capabilities required by the appearance of an installation. */
export interface AppearanceRepository {
  findAppearance(): Promise<ChosenAppearance>;
  findAppearanceLogo(mode: ThemeMode): Promise<AppLogo | null>;
  setAppearance(command: SetAppearance): Promise<void>;
  setAppearanceLogo(command: SetAppearanceLogo): Promise<void>;
}
