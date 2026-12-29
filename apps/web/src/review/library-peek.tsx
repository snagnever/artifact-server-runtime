import {useEffect, useState} from "react";

import {api, type ArtifactDetails, type ArtifactVersion} from "@/api/client";
import {t} from "@/language/language";

import {ArtifactPicture} from "./artifact-picture.tsx";
import {
  ReviewDocumentFrame,
  versionLeaseBase,
  type PreviewDocument,
  type ReviewFrameBindings,
} from "./review-document-frame.tsx";
import {documentBaseUrl, mediaTypeEssence} from "./review-preview.tsx";
import {useReviewTheme} from "./review-theme.ts";

/** How long the pointer stays on a row before its page loads. */
const restMilliseconds = 180;

type Peek =
  | {readonly document: PreviewDocument; readonly kind: "page"; readonly versionId: string}
  | {readonly kind: "image"; readonly source: string}
  | {readonly kind: "none"};

const nothing = (): void => undefined;

/** The page is only a picture here, so no person comments on it or uses it. */
const pictureBindings: Omit<ReviewFrameBindings, "isLight" | "pageTheme"> = {
  annotateModeActive: false,
  annotations: [],
  onAnnotateModeChange: nothing,
  onPageScroll: nothing,
  onSelectAnnotation: nothing,
  onSelectionChange: nothing,
  onUnanchoredChange: nothing,
  readOnly: true,
  selectedThreadId: null,
  selectionRequest: 0,
};

async function readPeek(projectId: string, {version, manifest}: ArtifactVersion): Promise<Peek> {
  const {artifactId, id: versionId} = version;
  const entry = manifest.entries.find(({path}) => path === manifest.entryPath);
  const mediaType = entry === undefined ? "" : mediaTypeEssence(entry.mediaType);
  if (entry !== undefined && mediaType.startsWith("image/")) {
    return {kind: "image", source: api.versionMediaUrl(projectId, artifactId, versionId, entry.path)};
  }
  if (entry === undefined || mediaType !== "text/html") return {kind: "none"};
  const [html, base] = await Promise.all([
    api.versionFile(projectId, artifactId, versionId, entry.path),
    versionLeaseBase(projectId, artifactId, versionId),
  ]);
  return {
    document: {baseHref: documentBaseUrl(base, entry.path), entryPath: entry.path, html},
    kind: "page",
    versionId,
  };
}

/**
 * Show the start of the page of one artifact beside the list. The page gets no
 * connection to its data, so it asks nothing and counts no opening.
 */
export function LibraryPeek({artifact, onOpen, projectId}: {
  readonly artifact: ArtifactDetails["artifact"];
  readonly onOpen: () => void;
  readonly projectId: string;
}) {
  const theme = useReviewTheme();
  const {currentVersionId, id} = artifact;
  const [peek, setPeek] = useState<Peek | null>(null);
  useEffect(() => {
    let current = true;
    const timer = window.setTimeout(() => {
      void (async () => {
        try {
          const loaded = await readPeek(projectId, await api.version(projectId, id, currentVersionId));
          if (current) setPeek(loaded);
        } catch {
          // The list stays usable without the picture of the page.
          if (current) setPeek({kind: "none"});
        }
      })();
    }, restMilliseconds);
    return () => {
      current = false;
      window.clearTimeout(timer);
    };
  }, [currentVersionId, id, projectId]);

  // The former page stays until the next one is ready, so the area does not flash.
  return (
    <div className="as-home__peek">
      <div className="as-home__page" inert>
        {peek === null ? null : peek.kind === "page" ? (
          <ReviewDocumentFrame
            bindings={{...pictureBindings, isLight: !theme.dark, pageTheme: theme.choice}}
            key={peek.versionId}
            previewDocument={peek.document}
            title={t("Preview of {name}", {name: artifact.name})}
          />
        ) : peek.kind === "image" ? <img alt="" src={peek.source} /> : <ArtifactPicture artifact={artifact} />}
      </div>
      {/* The row of the list does the same for the keyboard. */}
      <button
        aria-label={t("Open {name}", {name: artifact.name})}
        className="as-home__open"
        onClick={onOpen}
        tabIndex={-1}
        type="button"
      />
    </div>
  );
}
