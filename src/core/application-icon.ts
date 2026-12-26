/** The file of a version that replaces the drawn icon of an installed artifact. */
export const applicationIconPath = "app-icon.png";

const smallestIconSide = 192;
const largestIconSide = 1_024;

const pngSignature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
/** The signature, then the length, the type, and the size fields of `IHDR`. */
const pngHeaderBytes = 24;

/**
 * Read the side of a square PNG image that a browser can use as an icon. Null
 * means that the bytes are not such an image.
 */
export function pngIconSide(bytes: Uint8Array): number | null {
  if (bytes.byteLength < pngHeaderBytes) return null;
  if (pngSignature.some((byte, index) => bytes[index] !== byte)) return null;
  if (String.fromCharCode(...bytes.subarray(12, 16)) !== "IHDR") return null;
  const header = new DataView(bytes.buffer, bytes.byteOffset, pngHeaderBytes);
  const width = header.getUint32(16);
  if (width !== header.getUint32(20)) return null;
  return width >= smallestIconSide && width <= largestIconSide ? width : null;
}

/**
 * Draw the icon of an artifact: the first letter of its name on a color that
 * its ID selects. The same artifact always has the same color.
 */
export function drawnApplicationIcon(artifact: {
  readonly id: string;
  readonly name: string;
}): string {
  let hue = 0;
  for (const character of artifact.id) {
    hue = (hue * 31 + (character.codePointAt(0) ?? 0)) % 360;
  }
  const letter = firstLetter(artifact.name);
  return [
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">',
    `<rect width="512" height="512" fill="hsl(${hue} 45% 34%)"/>`,
    '<text x="256" y="256" dy="0.36em" fill="#fff" font-family="sans-serif"',
    ` font-size="280" font-weight="600" text-anchor="middle">${escapeXml(letter)}</text>`,
    "</svg>",
  ].join("");
}

/** A name can start with a character that has no shape or is not valid in XML. */
function firstLetter(name: string): string {
  const letter = /[\p{L}\p{N}]\p{M}*/u.exec(name)?.[0];
  return letter?.toLocaleUpperCase("en") ?? "•";
}

function escapeXml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}
