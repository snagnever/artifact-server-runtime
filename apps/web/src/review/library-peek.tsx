import {useEffect, useRef, useState} from "react";

import {api, type ArtifactDetails, type ArtifactVersion} from "@/api/client";
import {t} from "@/language/language";

import type {ArtifactPicture as PictureIcon} from "../../../../src/core/drawn-icon.js";
import {ArtifactPicture} from "./artifact-picture.tsx";
import {
  ReviewDocumentFrame,
  versionLeaseBase,
  type PreviewDocument,
  type ReviewFrameBindings,
} from "./review-document-frame.tsx";
import {documentBaseUrl, mediaTypeEssence} from "./review-preview.tsx";
import {useReviewTheme} from "./review-theme.ts";

/** How long a row stays chosen or in view before its page loads. */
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
  onMarkPlace: nothing,
  onPageScroll: nothing,
  onSelectAnnotation: nothing,
  onSelectionChange: nothing,
  onSelectionPlace: nothing,
  onUnanchoredChange: nothing,
  readOnly: true,
  selectedThreadId: null,
  passageRequest: 0,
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

/** Read the page of an artifact after a delay. Null until the page is ready. */
function usePeek({currentVersionId, id, projectId}: ArtifactDetails["artifact"], wanted: boolean): Peek | null {
  const [peek, setPeek] = useState<Peek | null>(null);
  useEffect(() => {
    if (!wanted) return undefined;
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
  }, [currentVersionId, id, projectId, wanted]);
  return peek;
}

function PeekedPage({artifact, icon, peek}: {
  readonly artifact: ArtifactDetails["artifact"];
  readonly icon: PictureIcon | null;
  readonly peek: Peek;
}) {
  const theme = useReviewTheme();
  if (peek.kind === "none") return <ArtifactPicture artifact={artifact} icon={icon} />;
  if (peek.kind === "image") return <img alt="" src={peek.source} />;
  return (
    <ReviewDocumentFrame
      bindings={{...pictureBindings, isLight: !theme.dark, pageTheme: theme.choice}}
      key={peek.versionId}
      pageData="picture"
      previewDocument={peek.document}
      title={t("Preview of {name}", {name: artifact.name})}
    />
  );
}

/**
 * Show the start of the page of one artifact beside the list. The page gets no
 * connection to its data, so it asks nothing and counts no opening.
 */
export function LibraryPeek({artifact, icon, onOpen}: {
  readonly artifact: ArtifactDetails["artifact"];
  readonly icon: PictureIcon | null;
  /** Null while the list selects artifacts, so a click does not leave the selection. */
  readonly onOpen: (() => void) | null;
}) {
  // The former page stays until the next one is ready, so the area does not flash.
  const peek = usePeek(artifact, true);
  return (
    <div className="as-home__peek">
      <div className="as-home__page" inert>
        {peek === null ? null : <PeekedPage artifact={artifact} icon={icon} peek={peek} />}
      </div>
      {/* The row of the list does the same for the keyboard. */}
      {onOpen === null ? null : (
        <button
          aria-label={t("Open {name}", {name: artifact.name})}
          className="as-home__open"
          onClick={onOpen}
          tabIndex={-1}
          type="button"
        />
      )}
    </div>
  );
}

/**
 * The page of an artifact as a small picture in its row. The server creates no
 * pictures, so the page loads when the row comes into view.
 */
export function ArtifactThumbnail({artifact, icon}: {
  readonly artifact: ArtifactDetails["artifact"];
  readonly icon: PictureIcon | null;
}) {
  const place = useRef<HTMLSpanElement>(null);
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    if (place.current === null) return undefined;
    const observer = new IntersectionObserver((entries) => {
      if (!entries.some(({isIntersecting}) => isIntersecting)) return;
      setSeen(true);
      observer.disconnect();
    });
    observer.observe(place.current);
    return () => observer.disconnect();
  }, []);
  const peek = usePeek(artifact, seen);
  return (
    <span aria-hidden="true" className="as-thumbnail" data-kind={peek?.kind} inert ref={place}>
      {peek === null ? null : <PeekedPage artifact={artifact} icon={icon} peek={peek} />}
    </span>
  );
}
