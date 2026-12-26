/*
 * The check of an uploaded SVG file. It accepts a subset of XML that each
 * parser reads in the same way, and refuses everything else. It never changes a
 * file.
 */

const namePattern = "[A-Za-z_][A-Za-z0-9_.-]*(?::[A-Za-z_][A-Za-z0-9_.-]*)?";
const spacePattern = /[ \t\r\n]*/uy;
const elementStartPattern = new RegExp(`<(${namePattern})`, "uy");
const elementEndPattern = new RegExp(`</(${namePattern})[ \\t\\r\\n]*>`, "uy");
const attributePattern = new RegExp(
  `(${namePattern})[ \\t\\r\\n]*=[ \\t\\r\\n]*(?:"([^<"]*)"|'([^<']*)')`,
  "uy",
);
const declarationPattern =
  /<\?xml[ \t\r\n]+version[ \t\r\n]*=[ \t\r\n]*["']1\.[01]["'](?:[ \t\r\n]+encoding[ \t\r\n]*=[ \t\r\n]*["']utf-8["'])?(?:[ \t\r\n]+standalone[ \t\r\n]*=[ \t\r\n]*["'](?:yes|no)["'])?[ \t\r\n]*\?>/iuy;
// The document types that drawing programs write. A browser does not load them.
const documentTypePattern =
  /<!DOCTYPE[ \t\r\n]+svg(?:[ \t\r\n]+PUBLIC[ \t\r\n]+"-\/\/W3C\/\/DTD SVG [A-Za-z0-9. ]+\/\/EN"[ \t\r\n]+"https?:\/\/www\.w3\.org\/[A-Za-z0-9/._-]+")?[ \t\r\n]*>/uy;

/** Elements that run code or show another document. */
const refusedElements = new Set([
  "audio",
  "embed",
  "foreignobject",
  "handler",
  "iframe",
  "listener",
  "object",
  "script",
  "video",
]);

/** Attributes that name another resource. */
const referenceAttributes = new Set(["base", "href", "src"]);

const embeddedImage = /^data:image\/(?:avif|gif|jpe?g|png|webp)[;,]/iu;

/**
 * Report why an SVG file is not safe, or null for a safe file. The reason names
 * no content of the file.
 */
export function svgProblem(bytes: Uint8Array): string | null {
  let text: string;
  try {
    text = new TextDecoder("utf-8", {fatal: true}).decode(bytes);
  } catch {
    return "the file is not UTF-8 text";
  }
  return new SvgReader(text).problem();
}

/** Reads one file from its start to its end, and stops at the first problem. */
class SvgReader {
  readonly #text: string;
  #position = 0;
  /** The names of the elements that contain the current position. */
  readonly #open: string[] = [];
  /** The text of the current `style` element. A comment does not divide it. */
  #style = "";

  constructor(text: string) {
    this.#text = text;
  }

  problem(): string | null {
    this.#match(declarationPattern);
    let elements = 0;
    while (this.#position < this.#text.length) {
      const problem = this.#readText() ?? this.#readMarkup();
      if (problem !== null) return problem;
      if (this.#open.length === 0) elements += 1;
    }
    return this.#open.length > 0 || elements === 0 ? notWellFormed : null;
  }

  #match(pattern: RegExp): RegExpExecArray | null {
    pattern.lastIndex = this.#position;
    const match = pattern.exec(this.#text);
    if (match !== null) this.#position = pattern.lastIndex;
    return match;
  }

  #readText(): string | null {
    const end = this.#text.indexOf("<", this.#position);
    const content = this.#text.slice(this.#position, end === -1 ? undefined : end);
    this.#position = end === -1 ? this.#text.length : end;
    if (this.#open.length === 0 && content.trim() !== "" && content !== "\uFEFF") {
      return notWellFormed;
    }
    const decoded = decodeReferences(content);
    if (decoded === null) return notWellFormed;
    if (this.#open.at(-1) === "style") this.#style += decoded;
    return null;
  }

  #readMarkup(): string | null {
    if (this.#position >= this.#text.length) return null;
    if (this.#text.startsWith("<!--", this.#position)) return this.#skipTo("-->", 4);
    if (this.#text.startsWith("<![CDATA[", this.#position)) {
      const start = this.#position + 9;
      const problem = this.#open.length === 0 ? notWellFormed : this.#skipTo("]]>", 9);
      if (this.#open.at(-1) === "style") {
        this.#style += this.#text.slice(start, this.#position - 3);
      }
      return problem;
    }
    if (this.#open.length === 0 && this.#match(documentTypePattern) !== null) return null;
    if (this.#text.startsWith("</", this.#position)) return this.#readElementEnd();
    return this.#readElementStart();
  }

  #skipTo(terminator: string, from: number): string | null {
    const end = this.#text.indexOf(terminator, this.#position + from);
    if (end === -1) return notWellFormed;
    this.#position = end + terminator.length;
    return null;
  }

  #readElementEnd(): string | null {
    const name = this.#match(elementEndPattern)?.[1];
    if (name === undefined || this.#open.pop() !== localName(name)) return notWellFormed;
    if (localName(name) !== "style") return null;
    const style = this.#style;
    this.#style = "";
    return styleProblem(style);
  }

  #readElementStart(): string | null {
    const name = this.#match(elementStartPattern)?.[1];
    if (name === undefined) return "it has markup that this server does not accept";
    const element = localName(name);
    if (refusedElements.has(element)) return `it has the element ${element}`;
    // Only text can be in a style element.
    if (this.#open.at(-1) === "style") return notWellFormed;
    for (;;) {
      this.#match(spacePattern);
      if (this.#text.startsWith("/>", this.#position)) {
        this.#position += 2;
        return null;
      }
      if (this.#text.startsWith(">", this.#position)) {
        this.#position += 1;
        this.#open.push(element);
        return null;
      }
      const attribute = this.#match(attributePattern);
      if (attribute === null) return notWellFormed;
      const [, attributeName = "", quoted, apostrophed = ""] = attribute;
      const value = decodeReferences(quoted ?? apostrophed);
      if (value === null) return notWellFormed;
      const problem = attributeProblem(attributeName, value);
      if (problem !== null) return problem;
    }
  }
}

const notWellFormed = "it is not well-formed SVG";

/** The name without its namespace prefix. Letter case never makes a name safe. */
function localName(name: string): string {
  return name.slice(name.indexOf(":") + 1).toLowerCase();
}

function attributeProblem(attribute: string, value: string): string | null {
  const name = localName(attribute);
  if (name.startsWith("on")) return "it has an event attribute";
  if (name === "attributename") {
    const target = localName(value.trim());
    // An animation can write the attribute that this check refuses.
    return target.startsWith("on") || referenceAttributes.has(target)
      ? "it animates an event attribute or a reference"
      : null;
  }
  if (referenceAttributes.has(name)) {
    const reference = value.trim();
    return reference === "" || reference.startsWith("#") || embeddedImage.test(reference)
      ? null
      : externalReference;
  }
  // A presentation attribute, such as fill, can also contain a reference. It has
  // no prefix, and a drawing program uses prefixes for its own attributes.
  return attribute.includes(":") ? null : styleProblem(value);
}

const externalReference = "it has an external reference";

/** Accept only references to the file itself and embedded data. */
function styleProblem(style: string): string | null {
  // An escape can hide the name of a function or of a rule.
  if (style.includes("\\")) return "its style has an escape character";
  if (/@import|(?:image|image-set|src)[ \t\r\n]*\(/iu.test(style)) return externalReference;
  const references = style.matchAll(/url[ \t\r\n]*\([ \t\r\n]*["']?[ \t\r\n]*([^ \t\r\n"')]{0,5})/giu);
  for (const [, target = ""] of references) {
    if (!target.startsWith("#") && target.toLowerCase() !== "data:") return externalReference;
  }
  return null;
}

const namedReferences = new Map([
  ["amp", "&"],
  ["apos", "'"],
  ["gt", ">"],
  ["lt", "<"],
  ["quot", '"'],
]);

/** Replace character references. Returns null for a reference to an entity. */
function decodeReferences(value: string): string | null {
  if (!value.includes("&")) return value;
  let valid = true;
  const decoded = value.replaceAll(/&([^;&]{0,10});?/gu, (reference, name: string) => {
    const named = namedReferences.get(name);
    const code = /^#(?:x([0-9a-f]+)|([0-9]+))$/iu.exec(name);
    const point = code === null
      ? Number.NaN
      : Number.parseInt(code[1] ?? code[2] ?? "", code[1] === undefined ? 10 : 16);
    if (reference.endsWith(";") && named !== undefined) return named;
    if (reference.endsWith(";") && point > 0 && point <= 0x10_FF_FF) {
      return String.fromCodePoint(point);
    }
    valid = false;
    return "";
  });
  return valid ? decoded : null;
}
