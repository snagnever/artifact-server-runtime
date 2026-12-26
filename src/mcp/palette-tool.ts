import {z} from "zod";

import {
  checkPalette,
  minimumColorDistance,
  minimumLightnessStep,
  minimumMarkContrast,
  minimumTextContrast,
  paletteKinds,
  visions,
} from "../core/palette.js";
import type {ToolGroupContext} from "./tool-group.js";
import {readOnlyAnnotations, successResult} from "./tool-results.js";

const colorSchema = z.string().regex(/^#[0-9a-f]{6}$/iu).describe("A color as #rrggbb.");

/** Register the tool that checks the colors of a page. */
export function registerPaletteTool(context: ToolGroupContext): void {
  context.register(
    "palette_check",
    {
      title: "Check a color palette",
      description:
        `Check 1 to 12 colors on one background. categorical is for the series of a chart: each color needs a contrast of ${minimumMarkContrast}:1 with the background, and each pair must stay different in typical vision, protanopia, deuteranopia, and tritanopia, with a distance of at least ${minimumColorDistance}. sequential is for ordered steps of one color: send them from one end to the other, and the lightness must change by at least ${minimumLightnessStep} in one direction; only the strongest color needs a contrast of ${minimumMarkContrast}:1. text is for text colors, with a contrast of ${minimumTextContrast}:1. problems says what to correct. Call it separately for the light and the dark theme. It stores nothing.`,
      inputSchema: z.object({
        background: colorSchema,
        colors: z.array(colorSchema).min(1).max(12),
        kind: z.enum(paletteKinds),
      }).strict(),
      outputSchema: z.object({
        closestPair: z.object({
          colors: z.array(z.string()),
          distance: z.number(),
          vision: z.enum(visions),
        }).strict().nullable()
          .describe("The two categorical colors that look most alike, and in which vision."),
        contrast: z.array(z.object({color: z.string(), ratio: z.number()}).strict()),
        passes: z.boolean(),
        problems: z.array(z.string()),
      }).strict(),
      annotations: readOnlyAnnotations,
    },
    (input) => successResult(checkPalette(input)),
  );
}
