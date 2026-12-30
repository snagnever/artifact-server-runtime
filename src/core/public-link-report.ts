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
