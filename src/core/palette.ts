/**
 * Checks for the colors of a chart, a theme, or a text on one background.
 *
 * The contrast ratio is the one of WCAG 2.2. The simulation of color vision
 * deficiency uses the matrices of Machado, Oliveira, and Fernandes (2009) for
 * complete deficiency, on linear RGB. The distance between two colors is the
 * Euclidean distance in Oklab (Ottosson, 2020), multiplied by 100.
 */

/** Contrast of text with its background: WCAG 2.2, success criterion 1.4.3. */
export const minimumTextContrast = 4.5;

/** Contrast of a chart mark with its background: success criterion 1.4.11. */
export const minimumMarkContrast = 3;

/**
 * The smallest distance between two colors that name different things. The
 * eight colors of Okabe and Ito, made for color vision deficiency, keep it.
 */
export const minimumColorDistance = 7.5;

/** The smallest change of lightness between two steps of an ordered palette. */
export const minimumLightnessStep = 6;

export const paletteKinds = ["categorical", "sequential", "text"] as const;
export type PaletteKind = (typeof paletteKinds)[number];

export const visions = ["typical", "protanopia", "deuteranopia", "tritanopia"] as const;
export type Vision = (typeof visions)[number];

type Triple = readonly [number, number, number];
type Matrix = readonly [Triple, Triple, Triple];

const visionMatrices = {
  deuteranopia: [
    [0.367322, 0.860646, -0.227968],
    [0.280085, 0.672501, 0.047413],
    [-0.01182, 0.04294, 0.968881],
  ],
  protanopia: [
    [0.152286, 1.052583, -0.204868],
    [0.114503, 0.786281, 0.099216],
    [-0.003882, -0.048116, 1.051998],
  ],
  tritanopia: [
    [1.255528, -0.076749, -0.178779],
    [-0.078411, 0.930809, 0.147602],
    [0.004733, 0.691367, 0.3039],
  ],
  typical: [[1, 0, 0], [0, 1, 0], [0, 0, 1]],
} as const satisfies Record<Vision, Matrix>;

const conesFromRgb: Matrix = [
  [0.4122214708, 0.5363325363, 0.0514459929],
  [0.2119034982, 0.6806995451, 0.1073969566],
  [0.0883024619, 0.2817188376, 0.6299787005],
];

const oklabFromCones: Matrix = [
  [0.2104542553, 0.793617785, -0.0040720468],
  [1.9779984951, -2.428592205, 0.4505937099],
  [0.0259040371, 0.7827717662, -0.808675766],
];

/** Two colors of a palette and the vision in which they look most alike. */
export interface ColorPair {
  readonly colors: readonly [string, string];
  readonly distance: number;
  readonly vision: Vision;
}

/** The result of the checks for one palette on one background. */
export interface PaletteReport {
  readonly closestPair: ColorPair | null;
  readonly contrast: readonly {readonly color: string; readonly ratio: number}[];
  readonly passes: boolean;
  readonly problems: readonly string[];
}

/** Check colors written as `#rrggbb` for one use on one background. */
export function checkPalette(input: {
  readonly background: string;
  readonly colors: readonly string[];
  readonly kind: PaletteKind;
}): PaletteReport {
  const {background, colors, kind} = input;
  const contrast = colors.map((color) => ({
    color,
    ratio: rounded(contrastRatio(color, background)),
  }));
  const pair = kind === "categorical" ? closestPair(colors) : null;
  const problems = [
    ...contrastProblems(contrast, kind),
    ...(pair !== null && pair.distance < minimumColorDistance
      ? [`${pair.colors[0]} and ${pair.colors[1]} look alike in ${pair.vision} vision: distance ${pair.distance}, minimum ${minimumColorDistance}.`]
      : []),
    ...(kind === "sequential" ? orderProblems(colors) : []),
  ];
  return {closestPair: pair, contrast, passes: problems.length === 0, problems};
}

/** The WCAG contrast ratio of two colors, from 1 to 21. */
export function contrastRatio(first: string, second: string): number {
  const [lighter = 0, darker = 0] = [luminance(first), luminance(second)]
    .toSorted((a, b) => b - a);
  return (lighter + 0.05) / (darker + 0.05);
}

/** The distance of two colors as a person with this vision sees them. */
export function colorDistance(first: string, second: string, vision: Vision): number {
  const [a, b] = [oklab(first, vision), oklab(second, vision)];
  return 100 * Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

function contrastProblems(
  contrast: PaletteReport["contrast"],
  kind: PaletteKind,
): string[] {
  const minimum = kind === "text" ? minimumTextContrast : minimumMarkContrast;
  // A light step of an ordered palette is close to the background on purpose.
  const checked = kind === "sequential"
    ? contrast.toSorted((a, b) => b.ratio - a.ratio).slice(0, 1)
    : contrast;
  return checked
    .filter(({ratio}) => ratio < minimum)
    .map(({color, ratio}) =>
      `${color} has contrast ${ratio} with the background, minimum ${minimum}.`
    );
}

function closestPair(colors: readonly string[]): ColorPair | null {
  const pairs = colors.flatMap((first, index) =>
    colors.slice(index + 1).flatMap((second) =>
      visions.map((vision): ColorPair => ({
        colors: [first, second],
        distance: rounded(colorDistance(first, second, vision)),
        vision,
      }))
    )
  );
  return pairs.toSorted((a, b) => a.distance - b.distance)[0] ?? null;
}

function orderProblems(colors: readonly string[]): string[] {
  const lightness = colors.map((color) => 100 * oklab(color, "typical")[0]);
  const steps = lightness.slice(1).map((value, index) => value - (lightness[index] ?? 0));
  const direction = Math.sign((lightness.at(-1) ?? 0) - (lightness[0] ?? 0));
  return steps.flatMap((step, index) =>
    step * direction < minimumLightnessStep
      ? [`The step from ${colors[index]} to ${colors[index + 1]} changes the lightness by ${rounded(step * direction)}, minimum ${minimumLightnessStep} in one direction.`]
      : []
  );
}

function luminance(color: string): number {
  const [red, green, blue] = linearRgb(color);
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}

function oklab(color: string, vision: Vision): Triple {
  const [red, green, blue] = multiply(visionMatrices[vision], linearRgb(color));
  const [long, medium, short] = multiply(conesFromRgb, [
    clamped(red),
    clamped(green),
    clamped(blue),
  ]);
  return multiply(oklabFromCones, [Math.cbrt(long), Math.cbrt(medium), Math.cbrt(short)]);
}

function linearRgb(color: string): Triple {
  return [linearChannel(color, 1), linearChannel(color, 3), linearChannel(color, 5)];
}

function linearChannel(color: string, start: number): number {
  const value = Number.parseInt(color.slice(start, start + 2), 16) / 255;
  return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
}

function multiply(matrix: Matrix, vector: Triple): Triple {
  const row = ([a, b, c]: Triple) => a * vector[0] + b * vector[1] + c * vector[2];
  return [row(matrix[0]), row(matrix[1]), row(matrix[2])];
}

function clamped(value: number): number {
  return Math.min(1, Math.max(0, value));
}

function rounded(value: number): number {
  return Math.round(value * 100) / 100;
}
