import {maximumLogoBytes} from "../../../../src/core/appearance.js";

/** The longest side of a picture after the browser makes it smaller. */
const largestSide = 512;

/** The files that a person can select. */
export const logoFileTypes = ".svg,.png,.jpg,.jpeg,.webp,image/svg+xml,image/png,image/jpeg,image/webp";

/**
 * Make a large picture smaller, so that a photo of a logo is no problem. A small
 * file and an SVG file do not change. The server decides if it accepts the image.
 */
export async function preparedLogo(file: File): Promise<Blob> {
  if (file.size <= maximumLogoBytes || /svg/iu.test(`${file.type} ${file.name}`)) return file;
  let picture: ImageBitmap;
  try {
    picture = await createImageBitmap(file);
  } catch {
    return file;
  }
  const scale = Math.min(1, largestSide / Math.max(picture.width, picture.height));
  const canvas = new OffscreenCanvas(
    Math.max(1, Math.round(picture.width * scale)),
    Math.max(1, Math.round(picture.height * scale)),
  );
  canvas.getContext("2d")?.drawImage(picture, 0, 0, canvas.width, canvas.height);
  picture.close();
  const lossless = await canvas.convertToBlob({type: "image/png"});
  return lossless.size <= maximumLogoBytes
    ? lossless
    : await canvas.convertToBlob({quality: 0.9, type: "image/webp"});
}
