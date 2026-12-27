import type {ReviewMode} from "@/api/client";
import {t} from "@/language/language";

interface ArtifactEntry {
  readonly artifactId: string;
  readonly mode: ReviewMode | null;
  readonly path: string | null;
}

/**
 * Find the Review address of an artifact link that had no session, now that
 * the person has one. The result is null if the person cannot see the artifact.
 */
export async function resolveArtifactEntry({artifactId, mode, path}: ArtifactEntry): Promise<string | null> {
  const link = new URL(`/artifacts/${encodeURIComponent(artifactId)}`, window.location.origin);
  if (mode !== null) link.searchParams.set("mode", mode);
  if (path !== null) link.searchParams.set("path", path);
  // Without text/html, the server answers with an error and not with this page again.
  const response = await fetch(link, {credentials: "same-origin", headers: {Accept: "application/json"}});
  if (response.status >= 500) throw new Error(t("Artifact Server could not open this link."));
  return response.ok ? `${response.url}${window.location.hash}` : null;
}
