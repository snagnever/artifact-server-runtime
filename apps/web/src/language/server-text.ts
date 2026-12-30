import {deletedPersonName} from "../../../../src/core/account-deletion.js";
import {currentLanguage, type PlainMessage, t} from "./language.ts";

/** Explanations of the server that a person can get, with their exact text. */
const knownTexts = [
  "A logo can have a maximum of 256 KiB.",
  "A logo must be an SVG, PNG, JPEG, or WebP image.",
  "A revoked API key cannot be rotated.",
  "A revoked or expired API key cannot be rotated.",
  "A valid email address is required.",
  "An administrator cannot change their own role.",
  "An administrator cannot deactivate their current member.",
  "New public requests are blocked. Copies already downloaded or cached outside Artifact Lib cannot be recalled.",
  "New public requests are blocked for successful items. Copies already downloaded or cached outside Artifact Lib cannot be recalled.",
  "A workspace has a maximum of 100 invitations that wait for an answer.",
  "This address is already in the list of people. Activate the person there if they have no access.",
  "The logo is empty.",
  "This invitation does not exist any more.",
  "This SVG file has a script, an external reference, or content that the server does not accept. Save it as a plain SVG or as a PNG.",
  "An admin blocked the public link of this artifact.",
  "The operator of the service blocked the public link of this artifact.",
  "The operator of the service blocked this public link. Only the operator can end the block.",
  "This public link is not blocked.",
  "This report does not exist any more.",
  "Only the creator of the project, an administrator, or an owner can do this.",
  "Project names must contain between 1 and 120 characters.",
  "The default project is always open.",
  "The person must be an active member of this installation.",
  "The project is open, so each member already enters it.",
  "Tags cannot contain control characters.",
] as const satisfies readonly PlainMessage[];

/** One text for each error code, for an explanation that has no translation. */
const codeTexts = {
  AGENT_NOT_FOUND: "This agent is no longer registered.",
  ARTIFACT_NOT_FOUND: "This artifact does not exist, or you do not have access to it.",
  AUTHENTICATION_REQUIRED: "Your session expired. Sign in again to continue.",
  AUTHORIZATION_DENIED: "You are signed in, but you do not have permission for this action.",
  CAPABILITY_UNAVAILABLE: "This server does not have this function.",
  COMMENT_NOT_FOUND: "This comment does not exist any more.",
  COMMENT_RESOLVED: "This comment is resolved and cannot get replies.",
  CSRF_TOKEN_MISSING: "Your browser session cannot authorize changes. Sign in again.",
  DATA_ACCESS_DENIED: "You do not have permission for this data.",
  DATA_QUOTA_EXCEEDED: "The storage is full. Delete some files, or ask for more space.",
  DATA_RATE_LIMITED: "There were too many requests. Wait a moment, and try again.",
  REQUEST_RATE_LIMITED: "There were too many requests. Wait a moment, and try again.",
  DISPATCH_STATE_CONFLICT: "The status of this send changed. Check Sent for the latest status.",
  DOCUMENT_CONFLICT: "The data changed during the operation. Try again.",
  DOCUMENT_NOT_FOUND: "This record does not exist any more.",
  DOCUMENT_TOO_LARGE: "This record is too large.",
  EMPTY_RESPONSE: "Artifact Lib could not complete the request.",
  FILE_NOT_FOUND: "This file does not exist.",
  FILE_TOO_LARGE: "This file is too large.",
  FOLDER_ALREADY_EXISTS: "A folder of this project already has this name.",
  FOLDER_NOT_FOUND: "This folder does not exist any more.",
  IDENTITY_NOT_FOUND: "This member or API key does not exist any more.",
  INTERNAL_ERROR: "Artifact Lib could not complete the request.",
  INVALID_COMMENT: "The server did not accept this comment.",
  INVALID_ERROR_RESPONSE: "Artifact Lib could not complete the request.",
  INVALID_SUCCESS_RESPONSE: "The server returned data that this page cannot read. Reload the page.",
  LIBRARY_LIMIT_REACHED: "This project has the most folders or templates that the server allows.",
  PUBLIC_LINK_BLOCKED: "An admin blocked the public link of this artifact.",
  PROJECT_NOT_FOUND: "This project does not exist or you no longer have access to it.",
  SOURCE_DRIFTED: "The linked file changed during the operation. Try again.",
  SOURCE_MISSING: "The linked file does not exist any more.",
  SOURCE_UNREADABLE: "The server cannot read the linked file.",
  UNEXPECTED_ERROR_RESPONSE: "Artifact Lib could not complete the request.",
  VERSION_NOT_FOUND: "This version does not exist.",
} as const satisfies Readonly<Record<string, PlainMessage>>;

const knownMessages: ReadonlyMap<string, PlainMessage> = new Map(
  knownTexts.map((text) => [text, text]),
);
const codeMessages: ReadonlyMap<string, PlainMessage> = new Map(Object.entries(codeTexts));

/** The names that the server gives to a person who wrote no name. */
const fixedNames = [deletedPersonName, "Local administrator"] as const satisfies readonly PlainMessage[];

/** The name of a person. The server writes one name after a deletion, and one for the first administrator. */
export function personName(name: string): string {
  const fixed = fixedNames.find((known) => known === name);
  return fixed === undefined ? name : t(fixed);
}

/**
 * Translate an explanation of the server, which writes in English. English
 * keeps the exact text. A text without a translation also stays in English.
 */
export function serverText(text: string, code: string | null = null): string {
  if (currentLanguage() === "en") return text;
  const message = knownMessages.get(text) ?? (code === null ? undefined : codeMessages.get(code));
  return message === undefined ? text : t(message);
}
