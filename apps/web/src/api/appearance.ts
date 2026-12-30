import {z} from "zod";

import {appThemes} from "../../../../src/core/app-theme.js";

const colorSchema = z.string().regex(/^#[0-9a-f]{6}$/u).nullable();

/** Validates how the screens look, what an administrator chose, and the default. */
export const appearanceSchema = z.object({
  chosen: z.object({color: colorSchema, theme: z.enum(appThemes).nullable()}),
  color: colorSchema,
  default: z.object({color: colorSchema, theme: z.enum(appThemes)}),
  logos: z.object({dark: z.string().nullable(), light: z.string().nullable()}),
  theme: z.enum(appThemes),
});

/** How the screens look, what an administrator chose, and the default of the server. */
export type AppearanceSettings = z.infer<typeof appearanceSchema>;
