import {z} from "zod";

import {readAppTheme} from "../core/app-theme.js";
import type {ThemeMode} from "../core/app-theme-colors.js";
import {
  type AppearanceRepository,
  type AppLogo,
  type ChosenAppearance,
  logoMediaTypes,
  type SetAppearance,
  type SetAppearanceLogo,
} from "../core/appearance.js";
import {readBrandColor} from "../core/brand-color.js";
import {type SqliteBatch, statement} from "./sqlite-statement.js";

/** The names of the rows in `installation_settings` of every database. */
const themeSetting = "app_theme";
const colorSetting = "app_color";
const logoSettings = {dark: "app_logo_dark", light: "app_logo_light"} as const;

/** The rows that decide the appearance. */
export const appearanceSettings = [
  themeSetting, colorSetting, logoSettings.light, logoSettings.dark,
] as const;

/**
 * The part of each value that a page load needs. A logo starts with its version
 * and its type, so this part never contains the image.
 */
export const appearanceValueCharacters = 64;

const appearanceRowsSchema = z.array(z.object({name: z.string(), value: z.string()}));
const logoRowsSchema = z.array(z.object({value: z.string()})).max(1);

/** One row to write. A null value deletes the row. */
export interface AppearanceSetting {
  readonly name: string;
  readonly value: string | null;
}

/** The name of the row with the logo of one mode. */
export function logoSetting(mode: ThemeMode): string {
  return logoSettings[mode];
}

/** Read the appearance from the start of the value of each row. */
export function appearanceFrom(rows: readonly object[] | undefined): ChosenAppearance {
  const values = new Map(
    appearanceRowsSchema.parse(rows).map(({name, value}) => [name, value]),
  );
  const version = (mode: ThemeMode) =>
    values.get(logoSettings[mode])?.split(" ", 1)[0] ?? null;
  return {
    color: readBrandColor(values.get(colorSetting)),
    logos: {dark: version("dark"), light: version("light")},
    theme: readAppTheme(values.get(themeSetting)),
  };
}

/** Read the image from the row of a logo. */
export function logoFrom(rows: readonly object[] | undefined): AppLogo | null {
  const value = logoRowsSchema.parse(rows)[0]?.value;
  if (value === undefined) return null;
  const [, mediaType, content = ""] = value.split(" ", 3);
  return {
    bytes: new Uint8Array(Buffer.from(content, "base64")),
    mediaType: z.enum(logoMediaTypes).parse(mediaType),
  };
}

/** The rows that a change of the theme or the color writes. */
export function changedSettings({color, theme}: SetAppearance): AppearanceSetting[] {
  return [
    ...(theme === undefined ? [] : [{name: themeSetting, value: theme}]),
    ...(color === undefined ? [] : [{name: colorSetting, value: color}]),
  ];
}

/** The row that a change of a logo writes. */
export function changedLogo({logo, mode}: SetAppearanceLogo): AppearanceSetting {
  return {
    name: logoSettings[mode],
    value: logo === null
      ? null
      : [logo.version, logo.mediaType, Buffer.from(logo.bytes).toString("base64")].join(" "),
  };
}

/** Store the appearance in SQLite, or in D1. */
export function createSqliteAppearanceRepository(batch: SqliteBatch): AppearanceRepository {
  const save = async (
    settings: readonly AppearanceSetting[],
    changedAt: string,
    principalId: string,
  ): Promise<void> => {
    if (settings.length === 0) return;
    await batch(settings.map(({name, value}) =>
      value === null
        ? statement("DELETE FROM installation_settings WHERE name = ?", name)
        : statement(
          `INSERT INTO installation_settings (
             name, value, changed_at, changed_by_principal_id
           ) VALUES (?, ?, ?, ?)
           ON CONFLICT (name) DO UPDATE SET value = excluded.value,
             changed_at = excluded.changed_at,
             changed_by_principal_id = excluded.changed_by_principal_id`,
          name,
          value,
          changedAt,
          principalId,
        )
    ));
  };
  return {
    findAppearance: async () => {
      const [rows] = await batch([statement(
        `SELECT name, substr(value, 1, ${appearanceValueCharacters}) AS value
           FROM installation_settings
          WHERE name IN (${appearanceSettings.map(() => "?").join(", ")})`,
        ...appearanceSettings,
      )]);
      return appearanceFrom(rows);
    },

    findAppearanceLogo: async (mode) => {
      const [rows] = await batch([statement(
        "SELECT value FROM installation_settings WHERE name = ?",
        logoSetting(mode),
      )]);
      return logoFrom(rows);
    },

    setAppearance: (command) =>
      save(changedSettings(command), command.changedAt, command.principalId),

    setAppearanceLogo: (command) =>
      save([changedLogo(command)], command.changedAt, command.principalId),
  };
}
