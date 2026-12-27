/**
 * Build the one address of an artifact, which a person shares. It opens the
 * current version: in Review for a signed-in person who can see the artifact,
 * and as a page without an account when the artifact has a public link.
 */
export function artifactBrowserUrl(
  applicationUrl: URL,
  artifactId: string,
): string {
  return new URL(`/artifacts/${artifactId}`, applicationUrl).toString();
}

/** Build the authenticated review URL of one exact version, which never follows a later one. */
export function artifactReviewUrl(
  applicationUrl: URL,
  projectId: string,
  artifactId: string,
  versionId: string,
): string {
  const reviewUrl = new URL("/review", applicationUrl);
  reviewUrl.search = new URLSearchParams({
    artifact: artifactId,
    project: projectId,
    version: versionId,
    view: "focus",
  }).toString();
  return reviewUrl.toString();
}

/** Build the authenticated review URL that follows the current version. */
export function artifactCurrentReviewUrl(
  applicationUrl: URL,
  projectId: string,
  artifactId: string,
): string {
  const reviewUrl = new URL("/review", applicationUrl);
  reviewUrl.search = new URLSearchParams({
    artifact: artifactId,
    project: projectId,
    view: "focus",
  }).toString();
  return reviewUrl.toString();
}

/** Build the review URL that asks a person to sign in and then opens the artifact. */
export function artifactEntryUrl(applicationUrl: URL, artifactId: string): string {
  const reviewUrl = new URL("/review", applicationUrl);
  reviewUrl.search = new URLSearchParams({artifact: artifactId, view: "focus"}).toString();
  return reviewUrl.toString();
}

/** Build the browser origin for one exact immutable version. */
export function versionBrowserUrl(
  applicationUrl: URL,
  contentDomain: string,
  contentToken: string,
): string {
  const versionUrl = new URL(applicationUrl);
  versionUrl.hostname = `${contentToken}.${contentDomain}`;
  versionUrl.pathname = "/";
  versionUrl.search = "";
  versionUrl.hash = "";
  return versionUrl.toString();
}

/** Build the browser URL for one file within an immutable version. */
export function versionFileBrowserUrl(
  applicationUrl: URL,
  contentDomain: string,
  contentToken: string,
  manifestPath: string,
): string {
  const fileUrl = new URL(
    versionBrowserUrl(applicationUrl, contentDomain, contentToken),
  );
  fileUrl.pathname = `/${manifestPath.split("/").map(encodeURIComponent).join("/")}`;
  return fileUrl.toString();
}

/** Build the one-time URL that establishes a private version browser session. */
export function contentBootstrapBrowserUrl(
  applicationUrl: URL,
  contentDomain: string,
  contentToken: string,
  bootstrapToken: string,
  destinationPath?: string,
): string {
  const bootstrapUrl = new URL(applicationUrl);
  bootstrapUrl.hostname = `${contentToken}.${contentDomain}`;
  bootstrapUrl.pathname = destinationPath === undefined
    ? "/"
    : `/${destinationPath.split("/").map(encodeURIComponent).join("/")}`;
  bootstrapUrl.search = new URLSearchParams({
    __artifact_bootstrap: bootstrapToken,
  }).toString();
  bootstrapUrl.hash = "";
  return bootstrapUrl.toString();
}

/** Build the content-host base URL for one short-lived embedded Review lease. */
export function previewLeaseBrowserUrl(
  applicationUrl: URL,
  contentDomain: string,
  leaseToken: string,
): string {
  return versionBrowserUrl(applicationUrl, contentDomain, leaseToken);
}
