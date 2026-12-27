import {useCallback, useEffect, useRef, useState} from "react";

import { api, type ArtifactVersion } from "@/api/client";
import {t} from "@/language/language";
import {errorText, formatBytes} from "@/lib/presentation";
import type { ReviewLink } from "@/review-frame/protocol";

import {
  PreviewState,
  ReviewDocumentFrame,
  TerminalPreviewState,
  versionLeaseBase,
  type PreviewActions,
  type PreviewDocument,
  type PreviewEntry,
  type ReviewFrameBindings,
} from "./review-document-frame.tsx";
import {openExternalLink} from "./review-links.ts";
import {PreviewSourceViews, SourceText} from "./source-views.tsx";

/** Markdown previews are rendered only up to this many source bytes. */
const markdownPreviewByteLimit = 1_048_576;

type RenderState =
  | {readonly status: "loading"}
  | {readonly status: "ready"; readonly previewDocument: PreviewDocument}
  | {readonly status: "error"; readonly error: Error};

/**
 * A declared `text/markdown` entry: a formatted Preview, rendered in the
 * browser into the same isolated review frame as HTML, and the original
 * Source. The renderer, highlighter, and diagram code load only here.
 */
export function MarkdownPreview({
  actions,
  artifactId,
  bindings,
  entry,
  onSelectPath,
  onSourceViewChange,
  projectId,
  sourceView,
  version,
}: {
  readonly actions: PreviewActions;
  readonly artifactId: string;
  readonly bindings: ReviewFrameBindings;
  readonly entry: PreviewEntry;
  readonly onSelectPath: (path: string) => void;
  readonly onSourceViewChange: (sourceView: boolean) => void;
  readonly projectId: string;
  readonly sourceView: boolean;
  readonly version: ArtifactVersion;
}) {
  const oversized = entry.size > markdownPreviewByteLimit;
  const [source, setSource] = useState<{readonly text: string} | {readonly error: Error} | null>(null);
  const [render, setRender] = useState<RenderState>({status: "loading"});
  const [attempt, setAttempt] = useState(0);
  const [sourceVisited, setSourceVisited] = useState(sourceView);
  const sourceTextRef = useRef<string | null>(null);
  // The first paint uses the current theme; later switches restyle the
  // rendered document in place, so the theme is not a render input.
  const isLightRef = useRef(bindings.isLight);
  const manifestPathsRef = useRef(version.manifest.entries.map((candidate) => candidate.path));
  if (sourceView && !sourceVisited) setSourceVisited(true);

  useEffect(() => {
    isLightRef.current = bindings.isLight;
  }, [bindings.isLight]);

  useEffect(() => {
    const controller = new AbortController();
    const {signal} = controller;
    if (oversized) {
      setRender({
        error: new Error(t("Markdown preview supports files up to 1 MiB. Download this file to read it.")),
        status: "error",
      });
      return () => controller.abort();
    }
    setRender({status: "loading"});
    // Start loading the renderer while the source and lease are in flight.
    const renderer = import("./markdown-renderer.ts");
    // A failed chunk load is reported through the render below, not as unhandled.
    void renderer.catch(() => undefined);
    void (async () => {
      try {
        const cached = sourceTextRef.current;
        const [text, baseHref] = await Promise.all([
          cached === null
            ? api.versionFile(projectId, artifactId, version.version.id, entry.path).then(
              (loaded) => {
                // Source stays readable even if the preview lease or renderer fails.
                sourceTextRef.current = loaded;
                if (!signal.aborted) setSource({text: loaded});
                return loaded;
              },
              (cause: unknown) => {
                if (!signal.aborted) {
                  setSource({error: cause instanceof Error ? cause : new Error(t("The source could not be read."))});
                }
                throw cause;
              },
            )
            : Promise.resolve(cached),
          versionLeaseBase(projectId, artifactId, version.version.id),
        ]);
        const {renderMarkdownDocument} = await renderer;
        const html = await renderMarkdownDocument(text, {
          baseHref,
          entryPath: entry.path,
          isLight: isLightRef.current,
          manifestPaths: manifestPathsRef.current,
          signal,
        });
        if (signal.aborted) return;
        setRender({
          previewDocument: {baseHref: null, entryPath: entry.path, html},
          status: "ready",
        });
      } catch (cause) {
        if (signal.aborted) return;
        setRender({
          error: cause instanceof Error ? cause : new Error(t("Markdown rendering failed.")),
          status: "error",
        });
      }
    })();
    return () => controller.abort();
  }, [artifactId, attempt, entry.path, oversized, projectId, version.version.id]);

  const openLink = useCallback((link: ReviewLink): void => {
    if (link.kind === "path") {
      if (manifestPathsRef.current.includes(link.path)) onSelectPath(link.path);
      return;
    }
    openExternalLink(link);
  }, [onSelectPath]);

  // The review frame loads while the document renders, and is revealed once
  // initialised; the loading state sits over it until then.
  const preview = render.status === "error" ? (
    <TerminalPreviewState
      actions={actions}
      description={errorText(render.error)}
      mediaType={entry.mediaType}
      onRetry={oversized ? undefined : () => setAttempt((value) => value + 1)}
      path={entry.path}
      size={entry.size}
      title={t("Preview unavailable")}
    />
  ) : (
    <>
      <ReviewDocumentFrame
        bindings={bindings}
        linkRelay
        onOpenLink={openLink}
        previewDocument={render.status === "ready" ? render.previewDocument : null}
        suspended={sourceView}
        title={t("{artifact} version {number}", {artifact: version.version.artifactId, number: version.version.number})}
      />
      {render.status === "loading" ? (
        <PreviewState
          description={t("Rendering {path} from the selected version.", {path: entry.path})}
          title={t("Loading preview")}
        />
      ) : null}
    </>
  );
  const sourcePanel = oversized ? (
    <PreviewState
      description={t("Source is shown for Markdown files up to 1 MiB. Download this file to read it.")}
      title={t("Source unavailable")}
    />
  ) : source === null ? (
    <PreviewState description={t("Reading {path} from the selected version.", {path: entry.path})} title={t("Loading source")} />
  ) : "error" in source ? (
    <TerminalPreviewState
      actions={actions}
      description={errorText(source.error)}
      mediaType={entry.mediaType}
      path={entry.path}
      size={entry.size}
      title={t("Source unavailable")}
    />
  ) : (
    <SourceText text={source.text} />
  );

  return (
    <PreviewSourceViews
      label={t("Markdown views")}
      meta={`${entry.path} · ${formatBytes(entry.size)}`}
      onViewChange={onSourceViewChange}
      preview={preview}
      source={sourceVisited ? sourcePanel : null}
      sourceView={sourceView}
    />
  );
}
