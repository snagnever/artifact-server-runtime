import type {Hono} from "hono";
import {bodyLimit} from "hono/body-limit";
import {z} from "zod";

import {AppearanceService} from "../application/appearance.js";
import {appThemes} from "../core/app-theme.js";
import {themeModes} from "../core/app-theme-colors.js";
import {
  type Appearance,
  appliedAppearance,
  type ChosenAppearance,
  maximumLogoBytes,
} from "../core/appearance.js";
import {readBrandColor} from "../core/brand-color.js";
import {InvalidLogo} from "../core/errors.js";
import type {HttpEnvironment} from "./create-http-app.js";
import type {PageCapabilityRouteContext} from "./page-capability-routes.js";

const appearanceRoute = "/api/v1/appearance";
const logoRoute = `${appearanceRoute}/logos/:mode`;

const modeSchema = z.enum(themeModes);
const colorSchema = z.string().transform((value, context) => {
  const color = readBrandColor(value);
  if (color !== null) return color;
  context.addIssue({code: "custom", message: "A color must be such as #1a7f5a."});
  return z.NEVER;
});
const changeSchema = z.object({
  color: colorSchema.nullable().optional(),
  theme: z.enum(appThemes).nullable().optional(),
}).strict();

/** What the screens need: what applies, the choice, and the default of the server. */
function appearanceResponse(chosen: ChosenAppearance, serverDefault: Appearance) {
  const logo = (mode: (typeof themeModes)[number]) =>
    chosen.logos[mode] === null
      ? null
      : `${appearanceRoute}/logos/${mode}?v=${chosen.logos[mode]}`;
  return {
    ...appliedAppearance(chosen, serverDefault),
    chosen: {color: chosen.color, theme: chosen.theme},
    default: serverDefault,
    logos: {dark: logo("dark"), light: logo("light")},
  };
}

/**
 * Add the routes that read the appearance. The sign-in screen needs them, so call
 * this before the routes that need a login.
 */
export function registerAppearanceReadRoutes(
  app: Hono<HttpEnvironment>,
  serverDefault: Appearance,
  run: PageCapabilityRouteContext["run"],
): void {
  app.get(appearanceRoute, async (context) => {
    context.header("Cache-Control", "no-store");
    return context.json(appearanceResponse(
      await run(context, AppearanceService.use((appearance) => appearance.find())),
      serverDefault,
    ));
  });

  app.get(logoRoute, async (context) => {
    const mode = modeSchema.parse(context.req.param("mode"));
    const logo = await run(
      context,
      AppearanceService.use((appearance) => appearance.findLogo(mode)),
    );
    return context.body(new Uint8Array(logo.bytes), 200, {
      // The version in the address changes with the image.
      "Cache-Control": context.req.query("v") === undefined
        ? "no-store"
        : "public, max-age=31536000, immutable",
      "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; img-src data:; sandbox",
      "Content-Type": logo.mediaType,
      "X-Content-Type-Options": "nosniff",
    });
  });
}

/** Add the routes that change the appearance, for an administrator. */
export function registerAppearanceChangeRoutes(
  app: Hono<HttpEnvironment>,
  serverDefault: Appearance,
  {boundedJsonBody, run}: PageCapabilityRouteContext,
): void {
  app.put(appearanceRoute, boundedJsonBody, async (context) => {
    const change = changeSchema.parse(await context.req.json());
    const chosen = await run(context, AppearanceService.use((appearance) =>
      appearance.set(context.get("principal"), change)
    ));
    return context.json(appearanceResponse(chosen, serverDefault));
  });

  const boundedLogoBody = bodyLimit({
    maxSize: maximumLogoBytes,
    onError: () => {
      throw new InvalidLogo({
        message: `A logo can have a maximum of ${maximumLogoBytes / 1_024} KiB.`,
      });
    },
  });
  app.put(logoRoute, boundedLogoBody, async (context) => {
    const mode = modeSchema.parse(context.req.param("mode"));
    const image = new Uint8Array(await context.req.arrayBuffer());
    const chosen = await run(context, AppearanceService.use((appearance) =>
      appearance.setLogo(context.get("principal"), mode, image)
    ));
    return context.json(appearanceResponse(chosen, serverDefault));
  });

  app.delete(logoRoute, async (context) => {
    const mode = modeSchema.parse(context.req.param("mode"));
    const chosen = await run(context, AppearanceService.use((appearance) =>
      appearance.setLogo(context.get("principal"), mode, null)
    ));
    return context.json(appearanceResponse(chosen, serverDefault));
  });
}
