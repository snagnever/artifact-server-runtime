import {type ArtifactIcon, artifactIconNamed} from "./artifact-icon.js";

/*
 * An icon that an agent draws. The server never stores or returns markup: it
 * reads each shape of the SVG into a name and a few attributes with a known
 * form, and Review builds the picture from these values.
 */

/** The largest number of characters of an SVG that an agent sends. */
export const maximumDrawnIconCharacters = 4_000;

/** The shapes that a drawn icon can have. */
export const iconElements = [
  "circle", "ellipse", "line", "path", "polygon", "polyline", "rect",
] as const;

type IconElement = (typeof iconElements)[number];

const numberPattern = /^-?(?:\d+(?:\.\d*)?|\.\d+)$/u;
const sharePattern = /^(?:0|1|[01]?\.\d+)$/u;
// The only color is the color of the row, so an icon is correct in both themes.
const paintPattern = /^(?:none|currentColor)$/iu;

/** The form of the value of each attribute that a shape can have. */
const attributePatterns = {
  cx: numberPattern,
  cy: numberPattern,
  d: /^[Mm][\d\s,.+\-EeMmZzLlHhVvCcSsQqTtAa]*$/u,
  fill: paintPattern,
  "fill-opacity": sharePattern,
  "fill-rule": /^(?:evenodd|nonzero)$/u,
  height: numberPattern,
  opacity: sharePattern,
  points: /^[\d\s,.+\-Ee]+$/u,
  r: numberPattern,
  rx: numberPattern,
  ry: numberPattern,
  stroke: paintPattern,
  "stroke-opacity": sharePattern,
  width: numberPattern,
  x: numberPattern,
  x1: numberPattern,
  x2: numberPattern,
  y: numberPattern,
  y1: numberPattern,
  y2: numberPattern,
} as const;

type IconAttribute = keyof typeof attributePatterns;

const appearance = [
  "fill", "fill-opacity", "fill-rule", "opacity", "stroke", "stroke-opacity",
] as const satisfies readonly IconAttribute[];

const geometry = {
  circle: ["cx", "cy", "r"],
  ellipse: ["cx", "cy", "rx", "ry"],
  line: ["x1", "x2", "y1", "y2"],
  path: ["d"],
  polygon: ["points"],
  polyline: ["points"],
  rect: ["x", "y", "width", "height", "rx", "ry"],
} as const satisfies Record<IconElement, readonly IconAttribute[]>;

/** One shape of a drawn icon. */
export interface IconMark {
  readonly attributes: Readonly<Partial<Record<IconAttribute, string>>>;
  readonly element: IconElement;
}

/** The icon of an artifact: a name of the list, or a drawing on a square of 24 units. */
export type ArtifactPicture =
  | {readonly kind: "drawing"; readonly marks: readonly IconMark[]}
  | {readonly kind: "name"; readonly name: ArtifactIcon};

/** The icon that a text gives, or the reason why it gives none. */
export type IconReading =
  | {readonly icon: ArtifactPicture; readonly kind: "icon"}
  | {readonly kind: "problem"; readonly problem: string};

const problem = (text: string): IconReading => ({kind: "problem", problem: text});

const attributeSource = String.raw`\s+[A-Za-z][\w:.-]*\s*=\s*(?:"[^"<>]*"|'[^'<>]*')`;
const drawingPattern = new RegExp(
  String.raw`^<svg((?:${attributeSource})*)\s*>([\s\S]*)</svg\s*>$`,
  "u",
);
const markPattern = new RegExp(
  String.raw`\s*<([A-Za-z][\w:.-]*)((?:${attributeSource})*)\s*(?:/>|>\s*</\1\s*>)`,
  "uy",
);
const attributePattern = /([A-Za-z][\w:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/gu;
const elementNamePattern = /<\/?([A-Za-z][\w:.-]*)/u;

const elementList = iconElements.join(", ");

/** Attributes of the svg element that do not change the picture, because Review sets them. */
const ignoredRootAttributes = new Set([
  "aria-hidden", "class", "height", "role", "stroke-linecap", "stroke-linejoin",
  "stroke-width", "width", "xmlns",
]);

/** Read a name of the icon list, or an SVG that an agent drew. */
export function readIcon(input: string): IconReading {
  const text = input.trim();
  if (!text.startsWith("<")) {
    const name = artifactIconNamed(text);
    return name === null
      ? problem("The list has no icon with this name. artifact_guide without a topic has the names. As an alternative, send an SVG.")
      : {icon: {kind: "name", name}, kind: "icon"};
  }
  if (text.length > maximumDrawnIconCharacters) {
    return problem(`The SVG has more than ${maximumDrawnIconCharacters} characters. Draw a simpler icon.`);
  }
  const drawing = drawingPattern.exec(text);
  if (drawing === null) {
    return problem("The icon must be one complete <svg> element, with no text before or after it.");
  }
  const [, rootAttributes = "", content = ""] = drawing;
  return rootProblem(attributesOf(rootAttributes)) ?? readMarks(content);
}

function attributesOf(source: string): ReadonlyMap<string, string> {
  return new Map([...source.matchAll(attributePattern)].map((
    [, name = "", quoted, apostrophed = ""],
  ) => [name, (quoted ?? apostrophed).trim().replaceAll(/\s+/gu, " ")]));
}

function rootProblem(attributes: ReadonlyMap<string, string>): IconReading | null {
  if (!/^0[ ,]+0[ ,]+24[ ,]+24$/u.test(attributes.get("viewBox") ?? "")) {
    return problem("The svg element must have viewBox=\"0 0 24 24\".");
  }
  for (const [name, value] of attributes) {
    if (name === "viewBox" || ignoredRootAttributes.has(name)) continue;
    if (name === "fill" && value === "none") continue;
    if (name === "stroke" && /^currentColor$/iu.test(value)) continue;
    return problem(name === "fill" || name === "stroke"
      ? `The svg element has fill="none" and stroke="currentColor". Put another value of ${name} on each shape.`
      : `The svg element cannot have the attribute ${name}.`);
  }
  return null;
}

function readMarks(content: string): IconReading {
  const marks: IconMark[] = [];
  const end = content.trimEnd().length;
  markPattern.lastIndex = 0;
  let position = 0;
  while (position < end) {
    const match = markPattern.exec(content);
    const name = match?.[1] ?? elementNamePattern.exec(content.slice(position))?.[1];
    const element = iconElements.find((known) => known === name);
    if (name !== undefined && element === undefined) {
      return problem(`An icon cannot have the element ${name}. Use only ${elementList}.`);
    }
    if (match === null || element === undefined) {
      return problem(`An icon can have only complete shapes: ${elementList}. It has no text and no comment.`);
    }
    const allowed: readonly IconAttribute[] = [...geometry[element], ...appearance];
    const attributes: Partial<Record<IconAttribute, string>> = {};
    for (const [attribute, value] of attributesOf(match[2] ?? "")) {
      const known = allowed.find((candidate) => candidate === attribute);
      if (known === undefined) {
        return problem(`The element ${element} cannot have the attribute ${attribute}. Use only ${allowed.join(", ")}.`);
      }
      if (!attributePatterns[known].test(value)) {
        return problem(attributePatterns[known] === paintPattern
          ? `The value of ${known} must be none or currentColor. Review gives the icon its color.`
          : `The element ${element} has a value of ${known} that is not correct.`);
      }
      attributes[known] = value;
    }
    marks.push({attributes, element});
    position = markPattern.lastIndex;
  }
  return marks.length === 0
    ? problem(`The icon has no shape. Use ${elementList}.`)
    : {icon: {kind: "drawing", marks}, kind: "icon"};
}

/** The text that the server stores and returns for an icon: its name, or a short form of its SVG. */
export function iconText(icon: ArtifactPicture): string {
  return icon.kind === "name"
    ? icon.name
    : `<svg viewBox="0 0 24 24">${icon.marks.map(({attributes, element}) =>
      `<${element}${Object.entries(attributes).map(([name, value]) => ` ${name}="${value}"`).join("")}/>`
    ).join("")}</svg>`;
}

/** Read a stored or returned icon with the same check. A text that this version cannot read gives no icon. */
export function iconFromText(text: string | null): ArtifactPicture | null {
  if (text === null) return null;
  const reading = readIcon(text);
  return reading.kind === "icon" ? reading.icon : null;
}
