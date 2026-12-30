import {readWorkspaceHost} from "./workspace.js";

/** Why a visitor reports a public page. */
export const publicLinkReportReasons = {
  copyright: "copyright",
  /** A false login, a false payment, or another page that deceives people. */
  deception: "deception",
  other: "other",
  personalData: "personal_data",
} as const;

export type PublicLinkReportReason =
  typeof publicLinkReportReasons[keyof typeof publicLinkReportReasons];

export const maximumReportDetailsLength = 2_000;

/** A page with this number of open reports needs no more of them. */
export const maximumOpenReportsPerPage = 20;
export const maximumOpenReportsPerWorkspace = 1_000;

/** One report that an admin of the workspace reads. It never has the email. */
export interface PublicLinkReport {
  readonly artifactId: string;
  readonly artifactName: string;
  readonly createdAt: string;
  readonly currentVersionId: string;
  readonly details: string;
  readonly id: string;
  readonly projectId: string;
  readonly reason: PublicLinkReportReason;
}

/** One report that the operator of the service reads. */
export interface OperatorPublicLinkReport extends PublicLinkReport {
  /** When an admin of the workspace dismissed the report. */
  readonly dismissedAt: string | null;
  readonly reporterEmail: string | null;
}

/** What the address of a page names. */
export type PageAddress =
  | {readonly artifactId: string; readonly kind: "artifact"; readonly workspace: string}
  | {readonly contentToken: string; readonly kind: "content"};

const artifactPathPattern =
  /^\/(?:app|artifacts|review|view)\/(art_[0-9a-f-]{36})(?:\/|$)/iu;

/** Read the address that a person copied from a browser, or return null. */
export function readPageAddress(
  value: string,
  domains: {readonly content: string; readonly workspaces: string},
): PageAddress | null {
  const text = value.trim();
  const address = /^https?:\/\//iu.test(text) ? text : `https://${text}`;
  if (!URL.canParse(address)) return null;
  const {hostname, pathname} = new URL(address);
  const host = readWorkspaceHost(hostname, domains);
  if (host.kind === "content") return {contentToken: host.token, kind: "content"};
  if (host.kind !== "workspace") return null;
  const artifactId = artifactPathPattern.exec(pathname)?.[1];
  return artifactId === undefined
    ? null
    : {artifactId: artifactId.toLowerCase(), kind: "artifact", workspace: host.name};
}
