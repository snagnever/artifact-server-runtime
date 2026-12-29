import { ApiError, type ArtifactAction, type SourceFreshness } from "@/api/client";
import {currentLocale, t} from "@/language/language";
import {serverText} from "@/language/server-text";

/** Formats a stored ISO timestamp for the current browser locale. */
export function formatTimestamp(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? value
    : new Intl.DateTimeFormat(currentLocale(), {
      dateStyle: "medium",
      timeStyle: "short",
    }).format(date);
}

const relativeUnits: readonly (readonly [Intl.RelativeTimeFormatUnit, number])[] = [
  ["year", 31_536_000_000],
  ["month", 2_592_000_000],
  ["week", 604_800_000],
  ["day", 86_400_000],
  ["hour", 3_600_000],
  ["minute", 60_000],
];

/** Formats a stored ISO timestamp as relative time against a caller-held clock. */
export function formatRelativeTime(value: string, now: number): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  const elapsed = date.getTime() - now;
  const formatter = new Intl.RelativeTimeFormat(currentLocale(), { numeric: "auto" });
  for (const [unit, milliseconds] of relativeUnits) {
    if (Math.abs(elapsed) >= milliseconds) {
      return formatter.format(Math.round(elapsed / milliseconds), unit);
    }
  }
  return formatter.format(Math.round(elapsed / 1_000), "second");
}

function sizeNumber(value: number): string {
  return value.toLocaleString(currentLocale(), {maximumFractionDigits: 1, minimumFractionDigits: 1});
}

/** Formats a byte count without hiding its exact value at small sizes. */
export function formatBytes(value: number): string {
  if (value < 1_000) return `${value} B`;
  if (value < 1_000_000) return `${sizeNumber(value / 1_000)} kB`;
  if (value < 1_000_000_000) return `${sizeNumber(value / 1_000_000)} MB`;
  return `${sizeNumber(value / 1_000_000_000)} GB`;
}

/** Returns a useful operator-facing message for expected API failures. */
export function errorMessage(error: Error): string {
  if (!(error instanceof ApiError)) {
    return t("Artifact Lib could not complete the request.");
  }
  if (error.status === 401) {
    return t("Your session expired. Sign in again to continue.");
  }
  if (error.status === 403) {
    return t("You are signed in, but you do not have permission for this action.");
  }
  if (
    error.code === "ARTIFACT_MUTATION_CONFLICT"
    || error.code === "PUBLISH_CONFLICT"
  ) {
    return t("This artifact changed after you opened it. Reload before trying again.");
  }
  if (error.code === "PROJECT_ARCHIVED") {
    return t("This project is archived. Existing artifacts remain available, but new work is blocked.");
  }
  return errorText(error);
}

/** The explanation of a failure. Review writes its own, and the server writes in English. */
export function errorText(error: Error): string {
  return error instanceof ApiError ? serverText(error.message, error.code) : error.message;
}

/** Names the level of an artifact. Another person than its owner does not read "me". */
export function accessSettingLabel(
  value: "account_required" | "public_link" | "restricted",
  owned: boolean,
): string {
  if (value === "restricted") return owned ? t("Only me") : t("Only the owner");
  return value === "account_required" ? t("Project") : t("Public");
}

/** Converts one action kind into compact action-history text. */
export function actionLabel(value: ArtifactAction["action"]): string {
  switch (value) {
    case "capture":
      return t("Captured linked file");
    case "link":
      return t("Linked source file");
    case "relink":
      return t("Relinked source file");
    case "change_access":
      return t("Changed access");
    case "change_folder":
      return t("Changed folder");
    case "change_review_mode":
      return t("Changed review mode");
    case "change_runtime":
      return t("Changed page permissions");
    case "change_tags":
      return t("Replaced tags");
    case "change_template":
      return t("Changed template");
    case "comment_create":
      return t("Opened comment");
    case "comment_delete":
      return t("Deleted comment");
    case "comment_reopen":
      return t("Reopened comment");
    case "comment_reply":
      return t("Replied to comment");
    case "comment_resolve":
      return t("Resolved comment");
    case "comment_update":
      return t("Edited comment");
    case "delete":
      return t("Deleted artifact");
    case "delete_runtime_document":
      return t("Deleted a person's document");
    case "publish":
      return t("Published version");
    case "restore":
      return t("Restored version");
  }
  return actionHandled(value);
}

function actionHandled(value: never): never {
  throw new Error(`Unhandled artifact action: ${String(value)}`);
}

/** Names one linked file's state against the last capture. */
export function sourceFreshnessLabel(value: SourceFreshness): string {
  switch (value) {
    case "in-sync":
      return t("In sync");
    case "missing":
      return t("File missing");
    case "modified":
      return t("Modified on disk");
    case "unreadable":
      return t("Unreadable");
  }
  return freshnessHandled(value);
}

/**
 * How loudly a freshness state reads. Drift is ordinary product state, so it
 * draws the eye without alarming; only a file this server can no longer read
 * is a failure worth the destructive tone.
 */
export function sourceFreshnessTone(
  value: SourceFreshness,
): "danger" | "neutral" | "primary" {
  switch (value) {
    case "in-sync":
      return "neutral";
    case "modified":
      return "primary";
    case "missing":
    case "unreadable":
      return "danger";
  }
  return freshnessHandled(value);
}

/** One sentence saying what the drift means for what is on screen. */
export function sourceDriftDescription(
  value: SourceFreshness,
  view: "captured" | "live",
): string | null {
  if (value === "missing") {
    return t("The linked file is missing from disk. The last captured version is what everyone reads.");
  }
  if (value === "unreadable") {
    return t("The linked file cannot be read right now. The last captured version is what everyone reads.");
  }
  if (value !== "modified") return null;
  return view === "live"
    ? t("File changed on disk — showing live bytes.")
    : t("A newer state exists on disk. Comments and shared links stay on the captured version.");
}

function freshnessHandled(value: never): never {
  throw new Error(`Unhandled source freshness: ${String(value)}`);
}
