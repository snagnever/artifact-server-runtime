import {readFile} from "node:fs/promises";

import {describe, expect, test} from "vitest";

import {checkPalette} from "../../src/core/palette.js";
import {guideText} from "../../src/mcp/artifact-guide-tool.js";

const kitGuide = guideText("kit") ?? "";
const kitStyles = (await readFile(
  new URL("../../apps/web/public/page-kit/1.css", import.meta.url),
  "utf8",
)).replace(/^\/\*.+\*\/\n/u, "");

const darkStart = kitStyles.indexOf("@media (prefers-color-scheme: dark)");
const modes = {
  dark: kitStyles.slice(darkStart, kitStyles.indexOf(".work {")),
  light: kitStyles.slice(0, darkStart),
};

/** Each variable in a text, with its value. */
const values = (text: string) =>
  [...text.matchAll(/(--[a-z-]+: [^;]+);/gu)].map(([, value]) => value);

/** The value of one color variable of the style sheet in one mode. */
const kitColor = (mode: "dark" | "light", name: string) =>
  new RegExp(`--${name}: (#[0-9a-f]{6});`, "u").exec(modes[mode])?.[1] ?? `no ${name}`;

/** The category colors of the guide layouts: first the light set, then the dark set. */
const categorySets = [...(guideText("layouts") ?? "").matchAll(/`(#[0-9a-f]{6}(?: #[0-9a-f]{6})+)`/gu)]
  .map(([, set = ""]) => set.split(" "));

/** The background, surface, text, muted text, and accent of each theme in one mode. */
const themeColors = (mode: "dark" | "light") =>
  (guideText("themes") ?? "").split("\n")
    .filter((line) => line.startsWith(`| ${mode} |`))
    // The last color of the row is the border, which has no text.
    .map((line) => (line.match(/#[0-9a-f]{6}/gu) ?? []).slice(0, 5));

describe("design kit", () => {
  test("AGT-013-B: the colors of the kit are readable on the kit and on each theme", () => {
    for (const mode of ["light", "dark"] as const) {
      const color = (name: string) => kitColor(mode, name);
      const states = ["good", "warn", "bad"].map(color);
      const own = ["background", "surface", "text", "muted", "accent"].map(color);
      const categories = categorySets[mode === "light" ? 0 : 1] ?? [];
      expect(categories).toHaveLength(5);
      for (const ground of own.slice(0, 2)) {
        expect(checkPalette({background: ground, colors: categories, kind: "text"}).problems).toEqual([]);
      }
      const grounds = [own, ...themeColors(mode)];
      expect(grounds).toHaveLength(7);
      for (const [background = "", surface = "", ...texts] of grounds) {
        for (const ground of [background, surface]) {
          expect(checkPalette({background: ground, colors: [...texts, ...states], kind: "text"}).problems)
            .toEqual([]);
        }
        const accent = texts[2] ?? "";
        expect(checkPalette({background: accent, colors: [background], kind: "text"}).problems).toEqual([]);
      }
    }
  });

  test("AGT-013-F: the kit loads nothing, defines each variable, and stays in its layer", () => {
    expect(kitStyles).not.toMatch(/url\(|@import|@font-face/u);
    const defined = new Set([...kitStyles.matchAll(/(--[a-z-]+):/gu)].map(([, name]) => name));
    const used = [...kitStyles.matchAll(/var\((--[a-z-]+)\)/gu)].map(([, name]) => name);
    expect(used.length).toBeGreaterThan(0);
    expect(used.filter((name) => !defined.has(name))).toEqual([]);

    // An agent does not read the style sheet, so the guide must agree with it.
    const documented = values(kitGuide.split("```css\n")[1]?.split("```")[0] ?? "");
    expect(documented.length).toBeGreaterThan(20);
    expect(documented.filter((value) => !values(kitStyles).includes(value))).toEqual([]);
    const classes = [...(guideText("simple") ?? "").matchAll(/`\.([a-z]+)`/gu), ...kitGuide.matchAll(/`\.([a-z]+)`/gu)]
      .map(([, name = ""]) => name)
      .filter((name) => name !== "artifactserver");
    expect(classes.length).toBeGreaterThan(20);
    expect(classes.filter((name) => !new RegExp(`\\.${name}\\b`, "u").test(kitStyles))).toEqual([]);

    // The first brace opens the layer, and only the last one closes it.
    expect(kitStyles.startsWith("@layer kit {")).toBe(true);
    let depth = 0;
    const closings = [...kitStyles.matchAll(/[{}]/gu)].flatMap(({0: brace, index}) => {
      depth += brace === "{" ? 1 : -1;
      return depth === 0 ? [index] : [];
    });
    expect(closings).toEqual([kitStyles.trimEnd().length - 1]);
  });
});
