/** The largest number of different errors in the report of one opened page. */
export const maximumPageErrors = 20;

/** The largest number of characters in one text of a page error. */
export const maximumPageErrorCharacters = 500;

/** The kinds of errors that the browser reports for a page. */
export const pageErrorKinds = ["blocked", "resource", "script"] as const;

/** One kind of page error. */
export type PageErrorKind = (typeof pageErrorKinds)[number];

/** One error of a page. Its texts come from the page, so they are not trusted. */
export interface PageError {
  readonly kind: PageErrorKind;
  /** Null if the browser or Review does not know the line. */
  readonly line: number | null;
  readonly message: string;
  /** The file of the version that Review showed. */
  readonly path: string;
  /** The script or the resource. Null if the page itself contains the code. */
  readonly source: string | null;
}

/** What occurred when a manager of the artifact opened its current version. */
export interface PageReport {
  readonly errors: readonly PageError[];
  readonly openedAt: string;
}

/** Values used to replace the report of an artifact. */
export interface SavePageReport extends PageReport {
  readonly artifactId: string;
  readonly projectId: string;
  readonly versionId: string;
}

/** Persistent capabilities required by page reports. */
export interface PageReportRepository {
  /** The report of the current version, or null. */
  findPageReport(artifactId: string): Promise<PageReport | null>;
  /** False if the version is not the current one. Nothing changes then. */
  savePageReport(command: SavePageReport): Promise<boolean>;
}
