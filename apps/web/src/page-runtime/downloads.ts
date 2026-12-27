import type {PageConfirmations} from "./confirmations.ts";
import {type PageRequest, PageRequestRefused} from "./connection.ts";
import {maximumDownloadBytes, type PageResult} from "./protocol.ts";

/** One file that a page offers, with the name that the saved file gets. */
export interface OfferedDownload {
  readonly content: Blob;
  readonly mediaType: string;
  readonly name: string;
}

const maximumNameLength = 200;

/** Show one file of the page to the person, and save it after an acceptance. */
export async function saveDownload(
  confirmations: PageConfirmations,
  {content, mediaType, name}: Extract<PageRequest, {operation: "downloads.save"}>,
): Promise<PageResult> {
  if (content.size > maximumDownloadBytes) throw new PageRequestRefused("too_large");
  const file: OfferedDownload = {
    content,
    mediaType: shownMediaType(mediaType),
    name: downloadName(name),
  };
  await confirmations.confirm("downloads", {file, kind: "download"});
  saveFile(file);
  return {name: file.name, size: content.size};
}

/**
 * Remove every character that can form a path or change how the name looks. A
 * mark that reverses the direction of text can hide the real extension.
 */
export function downloadName(name: string): string {
  const cleaned = name
    .normalize("NFC")
    .replaceAll(/[\\/:]|\p{Cc}|\p{Cf}|\p{Zl}|\p{Zp}|\p{Cs}/gu, "")
    .replaceAll(/^[\s.]+|[\s.]+$/gu, "");
  if (cleaned === "") return "download";
  if (cleaned.length <= maximumNameLength) return cleaned;
  const extension = /\.[A-Za-z0-9]{1,16}$/u.exec(cleaned)?.[0] ?? "";
  return cleaned.slice(0, maximumNameLength - extension.length).toWellFormed() + extension;
}

function shownMediaType(mediaType: string): string {
  const [essence = ""] = mediaType.split(";", 1);
  return /^[\w.+-]+\/[\w.+-]+$/u.test(essence.trim())
    ? essence.trim().toLowerCase()
    : "application/octet-stream";
}

/** Save one file. The neutral type stops a browser from opening the file as a page. */
export function saveFile({content, name}: Pick<OfferedDownload, "content" | "name">): void {
  const url = URL.createObjectURL(new Blob([content], {type: "application/octet-stream"}));
  const link = document.createElement("a");
  link.download = name;
  link.href = url;
  link.click();
  // The browser reads the file after this task.
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
