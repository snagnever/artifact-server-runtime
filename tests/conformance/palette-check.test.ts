import {afterEach, beforeEach, describe, expect, test} from "vitest";
import {z} from "zod";

import type {PaletteKind} from "../../src/core/palette.js";
import {artifactGuides} from "../../src/mcp/artifact-guide-content.js";
import {type KeyActor, RestrictedAccessClient} from "../support/restricted-access.js";
import {
  createTestInstallation,
  removeTestInstallation,
  type RunningTestServer,
  startTestServer,
  type TestInstallation,
} from "../support/runtime-harness.js";

const reportSchema = z.object({
  closestPair: z.object({
    colors: z.array(z.string()),
    distance: z.number(),
    vision: z.string(),
  }).nullable(),
  contrast: z.array(z.object({color: z.string(), ratio: z.number()})),
  passes: z.boolean(),
  problems: z.array(z.string()),
});

interface Palette {
  readonly background: string;
  readonly colors: readonly string[];
  readonly kind: PaletteKind;
}

/** The colors in each table row of a guide that starts with one of these words. */
function colorRows(topic: string, first: readonly string[]) {
  const text = artifactGuides.find((guide) => guide.topic === topic)?.text ?? "";
  return text.split("\n").flatMap((line) => {
    const name = first.find((word) => line.startsWith(`| ${word} |`));
    return name === undefined ? [] : [{colors: line.match(/#[0-9a-f]{6}/gu) ?? [], name}];
  });
}

describe("palette check", () => {
  let installation: TestInstallation;
  let server: RunningTestServer;
  let client: RestrictedAccessClient;
  let agent: KeyActor;

  beforeEach(async () => {
    installation = await createTestInstallation();
    server = await startTestServer(installation);
    client = await RestrictedAccessClient.start(server, installation);
    agent = await client.member("Ana", "ana@example.com");
  });

  afterEach(async () => {
    await server.stop();
    await removeTestInstallation(installation);
  });

  const check = async ({background, colors, kind}: Palette) => {
    const answer = await client.mcp(
      agent,
      "palette_check",
      {background, colors: [...colors], kind},
    );
    expect(answer.isError).toBe(false);
    return reportSchema.parse(answer.structured);
  };

  test("AGT-011-B: the check calculates the contrast, and the colors of the guides pass", async () => {
    // WCAG 2.2 gives 21 for black on white, and #777777 is just below 4.5.
    const known = await check({background: "#ffffff", colors: ["#000000", "#777777"], kind: "text"});
    expect(known.contrast.map(({ratio}) => ratio)).toEqual([21, 4.48]);

    const themes = colorRows("themes", ["light", "dark"]);
    expect(themes).toHaveLength(12);
    const themePalettes = themes.flatMap(({colors}): Palette[] => {
      const [background = "", surface = "", text = "", muted = "", accent = ""] = colors;
      return [
        {background, colors: [text, muted, accent], kind: "text"},
        {background: surface, colors: [text, muted, accent], kind: "text"},
        // The text of a button that has the accent as its background.
        {background: accent, colors: [background], kind: "text"},
      ];
    });
    const charts = colorRows("charts", ["categorical", "sequential"]);
    expect(charts).toHaveLength(4);
    const chartPalettes = charts.map(({colors: [background = "", ...colors], name}): Palette => ({
      background,
      colors,
      kind: name === "categorical" ? "categorical" : "sequential",
    }));
    const reports = await Promise.all([...themePalettes, ...chartPalettes].map(check));
    expect(reports.flatMap(({problems}) => problems)).toEqual([]);
    expect(reports.every(({passes}) => passes)).toBe(true);
  });

  test("AGT-011-F: the check names each fault and refuses another color format", async () => {
    // Red and green of the same lightness look alike in deuteranopia.
    const alike = await check({
      background: "#ffffff",
      colors: ["#b5532a", "#6b7a1e", "#ffe680"],
      kind: "categorical",
    });
    expect(alike.passes).toBe(false);
    expect(alike.closestPair).toMatchObject({colors: ["#b5532a", "#6b7a1e"]});
    expect(["protanopia", "deuteranopia"]).toContain(alike.closestPair?.vision);
    expect(alike.problems).toHaveLength(2);
    expect(alike.problems[0]).toContain("#ffe680 has contrast");
    expect(alike.problems[1]).toContain("#b5532a and #6b7a1e look alike");

    const order = await check({
      background: "#ffffff",
      colors: ["#cfe3f2", "#125a8c", "#64a1cb", "#063a61"],
      kind: "sequential",
    });
    expect(order.problems).toEqual([
      expect.stringContaining("The step from #125a8c to #64a1cb"),
    ]);

    const refused = await client.mcp(
      agent,
      "palette_check",
      {background: "white", colors: ["#000000"], kind: "text"},
    );
    expect(refused.isError).toBe(true);
  });
});
