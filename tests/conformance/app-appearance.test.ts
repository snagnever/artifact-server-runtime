import {readFile} from "node:fs/promises";

import {Effect} from "effect";
import {afterEach, beforeEach, describe, expect, test} from "vitest";
import {z} from "zod";

import {appThemes} from "../../src/core/app-theme.js";
import {
  appThemeColors,
  type ThemeColors,
  type ThemeMode,
  themeModes,
} from "../../src/core/app-theme-colors.js";
import {maximumLogoBytes} from "../../src/core/appearance.js";
import {brandColors, textContrastOf} from "../../src/core/brand-color.js";
import {contrastRatio} from "../../src/core/palette.js";
import {withAppearance} from "../../src/http/server-page.js";
import {parseDefaultAppearance} from "../../src/lifecycle/runtime-configuration.js";
import {insertMemberSession} from "../support/member-session.js";
import {
  type Actor,
  errorSchema,
  type RequestBody,
  RestrictedAccessClient,
} from "../support/restricted-access.js";
import {
  createTestInstallation,
  removeTestInstallation,
  type RunningTestServer,
  startTestServer,
  type TestInstallation,
} from "../support/runtime-harness.js";

const lookSchema = z.object({color: z.string().nullable(), theme: z.string().nullable()});
const appearanceSchema = lookSchema.extend({
  chosen: lookSchema.strict(),
  default: lookSchema.strict(),
  logos: z.object({dark: z.string().nullable(), light: z.string().nullable()}).strict(),
}).strict();

const route = "/api/v1/appearance";
const serverDefault = {color: "#aa2200", theme: "tide"} as const;
const nothing = {color: null, theme: null};
const png = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 9 9"><path d="M0 0h9v9z"/></svg>';

describe("the appearance of the application", () => {
  let client: RestrictedAccessClient;
  let installation: TestInstallation;
  let server: RunningTestServer;

  beforeEach(async () => {
    installation = await createTestInstallation();
    server = await startTestServer(installation, {defaultAppearance: serverDefault});
    client = await RestrictedAccessClient.start(server, installation);
  });

  afterEach(async () => {
    await server.stop();
    await removeTestInstallation(installation);
  });

  const read = async () =>
    appearanceSchema.parse(await (await client.api(null, "GET", route)).json());
  const choose = (actor: Actor | null, body: RequestBody) =>
    client.api(actor, "PUT", route, body);
  const sendLogo = (actor: Actor, mode: string, body: BodyInit) =>
    fetch(new URL(`${route}/logos/${mode}`, server.baseUrl), {
      body,
      headers: client.headersFor(actor),
      method: "PUT",
    });

  test("ADM-024-B: the choice of an administrator replaces the default of the server for each person, also before the login and after a restart", async () => {
    expect(await read()).toEqual({
      ...serverDefault,
      chosen: nothing,
      default: serverDefault,
      logos: {dark: null, light: null},
    });

    expect((await choose(client.administrator, {color: "#1A7F5A"})).status).toBe(200);
    expect(await read()).toMatchObject({color: "#1a7f5a", theme: "tide"});

    // The default color belongs to the default theme, so another theme does not get it.
    const answer = await choose(client.administrator, {color: null, theme: "editorial"});
    expect(appearanceSchema.parse(await answer.json())).toMatchObject({
      chosen: {color: null, theme: "editorial"},
      color: null,
      default: serverDefault,
      theme: "editorial",
    });

    await server.stop();
    server = await startTestServer(installation, {defaultAppearance: serverDefault});
    client = await RestrictedAccessClient.start(server, installation);
    expect(await read()).toMatchObject({color: null, theme: "editorial"});

    await choose(client.administrator, {theme: null});
    expect(await read()).toMatchObject({...serverDefault, chosen: nothing});
  });

  test("ADM-024-F: a member, a key, and a person without a login cannot change the look, and a value that names no theme or color changes nothing", async () => {
    const ana = await client.member("Ana", "ana@example.com");
    if (ana.memberId === null) throw new Error("The key has no member.");
    const anaBrowser = {cookies: insertMemberSession(installation, ana.memberId), id: ana.memberId};
    const change = {theme: "terminal"};
    const refused = await Promise.all([
      choose(anaBrowser, change),
      choose(ana, change),
      choose({id: "agent", memberId: null, token: installation.apiToken}, change),
      choose(null, change),
      sendLogo(anaBrowser, "light", svg),
      client.api(anaBrowser, "DELETE", `${route}/logos/light`),
      choose(client.administrator, {theme: "neon"}),
      choose(client.administrator, {color: "red; background: url(//example.com)"}),
      choose(client.administrator, {logo: "x"}),
    ]);
    expect(refused.map(({status}) => status))
      .toEqual([403, 403, 403, 401, 403, 403, 422, 422, 422]);
    expect(await read()).toMatchObject({...serverDefault, chosen: nothing});

    expect(await configured({})).toEqual({color: null, theme: "terracotta"});
    expect(await configured({
      ARTIFACT_SERVER_THEME: "forest",
      ARTIFACT_SERVER_THEME_COLOR: "#0055AA",
    })).toEqual({color: "#0055aa", theme: "forest"});
    await expect(configured({ARTIFACT_SERVER_THEME: "Forest"})).rejects.toMatchObject({
      field: "ARTIFACT_SERVER_THEME",
      reason: "invalid_value",
    });
    await expect(configured({ARTIFACT_SERVER_THEME_COLOR: "blue"})).rejects.toMatchObject({
      field: "ARTIFACT_SERVER_THEME_COLOR",
      reason: "invalid_value",
    });
  });

  test("ADM-026-B: a workspace has one logo for each mode, and each person reads it without a login", async () => {
    const light = appearanceSchema.parse(
      await (await sendLogo(client.administrator, "light", svg)).json(),
    ).logos.light;
    await sendLogo(client.administrator, "dark", png);
    const {logos} = await read();
    expect(logos.light).toBe(light);
    if (logos.light === null || logos.dark === null) throw new Error("A logo is missing.");

    const image = await client.api(null, "GET", logos.light);
    expect(await image.text()).toBe(svg);
    expect(image.headers.get("content-type")).toBe("image/svg+xml");
    expect(image.headers.get("cache-control")).toContain("immutable");
    const dark = await client.api(null, "GET", logos.dark);
    expect(new Uint8Array(await dark.arrayBuffer())).toEqual(png);
    expect(dark.headers.get("content-type")).toBe("image/png");

    // Another image has another address, so no browser keeps the old one.
    await sendLogo(client.administrator, "light", svg.replace("9z", "8z"));
    expect((await read()).logos.light).not.toBe(light);

    expect((await client.api(client.administrator, "DELETE", `${route}/logos/light`)).status)
      .toBe(200);
    expect((await read()).logos).toEqual({dark: logos.dark, light: null});
    expect((await client.api(null, "GET", `${route}/logos/light`)).status).toBe(404);
  });

  test("ADM-026-F: a logo with a script, an external reference, another type, or too many bytes is refused, and the browser runs nothing from a logo", async () => {
    await sendLogo(client.administrator, "light", svg);
    const before = await read();
    const refused = await Promise.all([
      sendLogo(client.administrator, "light", svg.replace("<path", "<script>1</script><path")),
      sendLogo(client.administrator, "light", svg.replace("<path", '<path onload="x()"')),
      sendLogo(client.administrator, "light", svg.replace("<path", '<image href="https://example.com/a.png"/><path')),
      sendLogo(client.administrator, "light", "<!doctype html><title>Logo</title>"),
      sendLogo(client.administrator, "light", "GIF89a"),
      sendLogo(client.administrator, "light", ""),
      sendLogo(client.administrator, "light", new Uint8Array(maximumLogoBytes + 1)),
      sendLogo(client.administrator, "sepia", svg),
    ]);
    expect(refused.map(({status}) => status)).toEqual(refused.map(() => 422));
    const [withScript] = refused;
    expect(errorSchema.parse(await withScript?.json()).error.message)
      .toContain("This SVG file has a script");
    expect(await read()).toEqual(before);

    const image = await client.api(null, "GET", `${route}/logos/light`);
    expect(image.headers.get("content-security-policy")).toContain("default-src 'none'");
    expect(image.headers.get("content-security-policy")).toContain("sandbox");
    expect(image.headers.get("x-content-type-options")).toBe("nosniff");
  });
});

describe("the colors of the themes", () => {
  const modes = appThemes.flatMap((theme) => themeModes.map((mode) => ({mode, theme})));

  test("ADM-025-B: each theme has the same colors in the application and on the pages of the server, and its text is readable in both modes", async () => {
    const styles = (await Promise.all(["review.css", "app-themes.css"].map((name) =>
      readFile(new URL(`../../apps/web/src/review/${name}`, import.meta.url), "utf8")
    ))).join("\n");
    for (const {mode, theme} of modes) {
      const colors: ThemeColors = appThemeColors[theme][mode];
      expect(stylesOf(styles, theme, mode), `${theme}, ${mode}`).toEqual(colors);
      const minimum = textContrastOf(theme);
      const grounds = [colors.ground, colors.canvas, colors.field, colors.raised];
      for (const ink of [colors.text, colors.subtle, colors.muted, colors.accent]) {
        for (const ground of grounds) {
          expect(contrastRatio(ink, ground), `${ink} on ${ground} in ${theme}`)
            .toBeGreaterThanOrEqual(minimum);
        }
      }
      expect(contrastRatio(colors.onAction, colors.action)).toBeGreaterThanOrEqual(minimum);
    }
    const page = withAppearance("<style>a{}</style>", {color: null, theme: "forest"});
    expect(page).toContain(`--canvas:${appThemeColors.forest.light.canvas}`);
    expect(page).toContain(`--canvas:${appThemeColors.forest.dark.canvas}`);
  });

  test("ADM-025-F: a brand color that is too light, too dark, or equal to the ground still gives readable text in each theme and mode", () => {
    const levels = ["00", "40", "80", "c0", "ff"];
    const brands = levels.flatMap((red) => levels.flatMap((green) =>
      levels.map((blue) => `#${red}${green}${blue}`)
    ));
    const weak: string[] = [];
    for (const {mode, theme} of modes) {
      const colors: ThemeColors = appThemeColors[theme][mode];
      const minimum = textContrastOf(theme);
      for (const brand of [...brands, colors.ground, colors.canvas]) {
        const made = brandColors(brand, theme, mode);
        const pairs: readonly (readonly [string, string, number])[] = [
          ...[colors.ground, colors.canvas, colors.field, colors.raised].map(
            (ground) => [made.accent, ground, minimum] as const,
          ),
          ...[colors.text, colors.subtle, colors.muted, made.onSoft].map(
            (ink) => [ink, made.soft, minimum] as const,
          ),
          [made.onAction, made.action, minimum],
          [made.onAction, made.actionHover, minimum],
          ["#ffffff", made.pin, minimum],
          [made.action, colors.ground, 1.25],
        ];
        for (const [ink, ground, least] of pairs) {
          if (contrastRatio(ink, ground) < least) {
            weak.push(`${brand} in ${theme}, ${mode}: ${ink} on ${ground}`);
          }
        }
      }
    }
    expect(weak).toEqual([]);
    // A readable brand color stays as it is.
    expect(brandColors("#0055aa", "original", "light")).toMatchObject({
      accent: "#0055aa",
      action: "#0055aa",
      onAction: "#ffffff",
    });
    expect(brandColors("#ffd60a", "original", "light")).toMatchObject({
      action: "#ffd60a",
      onAction: "#000000",
    });
  });
});

function configured(environment: NodeJS.ProcessEnv) {
  return Effect.runPromise(parseDefaultAppearance(environment));
}

/** The names of the table and the names of the styles. */
const styleNames = {
  accent: "iris",
  action: "action",
  border: "border",
  canvas: "canvas",
  field: "field",
  fold: "iris-fold",
  ground: "ground",
  muted: "muted",
  onAction: "on-action",
  raised: "surface-raised",
  soft: "iris-soft",
  subtle: "subtle",
  text: "text",
} as const satisfies Record<keyof ThemeColors, string>;

/** Read the colors of one theme and mode from the text of the styles. */
function stylesOf(styles: string, theme: string, mode: ThemeMode) {
  const modeName = mode === "light" ? "dawn" : "moon";
  const themeSelector = `:root[data-app-theme="${theme}"][data-review-theme="${modeName}"] {`;
  const originalSelector = mode === "light" ? ':root[data-review-theme="dawn"] {' : ":root {";
  const selector = theme === "original" ? `\n${originalSelector}` : themeSelector;
  const start = styles.indexOf(selector);
  if (start === -1) throw new Error(`The styles have no ${selector}`);
  const block = styles.slice(start, styles.indexOf("}", start));
  return Object.fromEntries(Object.entries(styleNames).map(([name, style]) => {
    const value = new RegExp(`--as-${style}: (#[0-9a-f]+);`, "u").exec(block)?.[1] ?? "";
    const complete = value.length === 4 ? value.replace(/[0-9a-f]/gu, "$&$&") : value;
    return [name, complete];
  }));
}
