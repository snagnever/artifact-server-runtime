/*
 * The build puts this object in the place of the global `Buffer` of Node.js. It
 * has only the functions that the server rules of the page test use.
 */

type Encoding = "base64url" | "utf8";

function bytesOf(text: string, encoding: Encoding): Uint8Array {
  if (encoding === "utf8") return new TextEncoder().encode(text);
  try {
    const plain = atob(text.replaceAll("-", "+").replaceAll("_", "/"));
    return Uint8Array.from(plain, (character) => character.charCodeAt(0));
  } catch {
    // Node.js ignores what is not base64, and the caller then finds no cursor.
    return new Uint8Array();
  }
}

export const Buffer = {
  byteLength: (text: string, encoding: Encoding): number =>
    bytesOf(text, encoding).byteLength,
  from: (text: string, encoding: Encoding) => {
    const bytes = bytesOf(text, encoding);
    return {
      toString: (target: Encoding): string =>
        target === "utf8"
          ? new TextDecoder().decode(bytes)
          : btoa(Array.from(bytes, (byte) => String.fromCharCode(byte)).join(""))
            .replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", ""),
    };
  },
};
