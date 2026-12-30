import { useCallback, useEffect, useMemo, useRef, useState, type ComponentType } from "react";

import {
  api, ApiError,
  type ArtifactVersion,
} from "@/api/client";
import {type PlainMessage, t} from "@/language/language";
import {errorText} from "@/lib/presentation";
import {dataFileKind} from "./data-file-kind.ts";
import {connectReviewPage} from "./page-data-connection.ts";
import {PageConfirmationRequest} from "./page-confirmation.tsx";
import {MotionNotice} from "./page-device.tsx";
import {MemberViewNotice, PageDataRequest} from "./page-data-consent.tsx";
import {
  PreviewState,
  ReviewDocumentFrame,
  TerminalPreviewState,
  versionLeaseBase,
  type PageDataBinding,
  type PageFragment,
  type PreviewActions,
  type PreviewDocument,
  type PreviewEntry,
  type ReviewFrameBindings,
} from "./review-document-frame.tsx";
import {confirmExternalLink, openExternalLink} from "./review-links.ts";

import {refusePort} from "@/page-runtime/protocol";
import type {ReviewLink} from "@/review-frame/protocol";

import type {PageTypedFields} from "./page-typed-fields.ts";
import type {PageActions} from "./use-page-actions.ts";
import type {PageReportBinding} from "./use-page-report.ts";
import type { PageDataSession } from "./use-page-data.ts";

/** Render one exact immutable manifest entry in the Artifact Server preview surface. */
export function ReviewPreview({
  annotateModeActive,
  annotations,
  artifactId,
  artifactName,
  fragment,
  isLight,
  markdownSourceView,
  onAnnotateModeChange,
  onMarkPlace,
  onMarkdownSourceViewChange,
  onOpenRawArtifact,
  onPageScroll,
  onSelectAnnotation,
  onSelectPath,
  onViewFiles,
  onSelectionChange,
  onSelectionPlace,
  passageRequest,
  selectionRequest,
  onUnanchoredChange,
  opening,
  pageActions,
  pageData,
  pageTheme,
  pageReport,
  projectId,
  readOnly,
  selectedThreadId,
  selectedPath,
  typedFields,
  version,
}: ReviewFrameBindings & {
  readonly artifactId: string;
  readonly artifactName: string;
  readonly fragment: PageFragment;
  readonly markdownSourceView: boolean;
  readonly onMarkdownSourceViewChange: (sourceView: boolean) => void;
  readonly onOpenRawArtifact: () => void;
  readonly onSelectPath: (path: string) => void;
  readonly onViewFiles: () => void;
  readonly opening: boolean;
  readonly pageActions: PageActions;
  readonly pageData: PageDataSession;
  readonly pageReport: PageReportBinding | null;
  readonly projectId: string;
  readonly selectedPath: string | null;
  readonly typedFields: PageTypedFields;
  readonly version: ArtifactVersion | null;
}) {
  if (version === null) {
    return (
      <PreviewState
        description={t("Loading this version.")}
        title={t("Loading preview")}
      />
    );
  }
  const path = selectedPath ?? version.manifest.entryPath;
  const entry = version.manifest.entries.find(
    (candidate) => candidate.path === path,
  );
  const commonActions: PreviewActions = {
    downloadUrl: entry === undefined
      ? null
      : api.versionFileUrl(projectId, artifactId, version.version.id, entry.path),
    entryPath: version.manifest.entryPath,
    onOpenRawArtifact,
    onViewFiles,
    opening,
  };
  if (entry === undefined) {
    return (
      <TerminalPreviewState
        actions={commonActions}
        description={t("This path isn’t in v{number}. Choose another file in this version.", {number: version.version.number})}
        mediaType="unknown"
        path={path}
        size={null}
        title={t("File not found")}
      />
    );
  }
  const mediaType = mediaTypeEssence(entry.mediaType);
  const identity = `${version.version.id}:${entry.path}`;
  const bindings: ReviewFrameBindings = {
    annotateModeActive,
    annotations,
    isLight,
    onAnnotateModeChange,
    onMarkPlace,
    onPageScroll,
    onSelectAnnotation,
    onSelectionChange,
    onSelectionPlace,
    passageRequest,
    selectionRequest,
    onUnanchoredChange,
    pageTheme,
    readOnly,
    selectedThreadId,
  };
  if (mediaType === "text/html") {
    return (
      <HtmlPreview
        actions={commonActions}
        artifactId={artifactId}
        bindings={bindings}
        entry={entry}
        fragment={fragment}
        key={pageData.asMember ? `${identity} as member` : identity}
        pageActions={pageActions}
        pageData={pageData}
        pageReport={pageData.asMember ? null : pageReport}
        projectId={projectId}
        typedFields={typedFields}
        version={version}
      />
    );
  }
  if (mediaType === "text/markdown") {
    return (
      <LazyMarkdownPreview
        actions={commonActions}
        artifactId={artifactId}
        bindings={bindings}
        entry={entry}
        key={identity}
        onSelectPath={onSelectPath}
        onSourceViewChange={onMarkdownSourceViewChange}
        projectId={projectId}
        sourceView={markdownSourceView}
        version={version}
      />
    );
  }
  if (mediaType.startsWith("image/") || mediaType.startsWith("video/")) {
    return (
      <NativeMediaPreview
        actions={commonActions}
        artifactName={artifactName}
        entry={entry}
        key={identity}
        kind={mediaType.startsWith("image/") ? "image" : "video"}
        onProbe={() => api.probeVersionMedia(
          projectId,
          artifactId,
          version.version.id,
          entry.path,
        )}
        source={api.versionMediaUrl(
          projectId,
          artifactId,
          version.version.id,
          entry.path,
        )}
      />
    );
  }
  const dataKind = dataFileKind(mediaType);
  if (dataKind !== null) {
    return (
      <LazyDataFilePreview
        actions={commonActions}
        artifactId={artifactId}
        entry={entry}
        key={identity}
        kind={dataKind}
        projectId={projectId}
        version={version}
      />
    );
  }
  return (
    <TerminalPreviewState
      actions={commonActions}
      description={t("This type of file has no preview. Download it to open it in a suitable app.")}
      mediaType={entry.mediaType}
      path={entry.path}
      size={entry.size}
      title={t("Preview not supported")}
    />
  );
}

function HtmlPreview({
  actions,
  artifactId,
  bindings,
  entry,
  fragment,
  pageActions,
  pageData,
  pageReport,
  projectId,
  typedFields: fields,
  version,
}: {
  readonly actions: PreviewActions;
  readonly artifactId: string;
  readonly bindings: ReviewFrameBindings;
  readonly entry: PreviewEntry;
  readonly fragment: PageFragment;
  readonly pageActions: PageActions;
  readonly pageData: PageDataSession;
  readonly pageReport: PageReportBinding | null;
  readonly projectId: string;
  readonly typedFields: PageTypedFields;
  readonly version: ArtifactVersion;
}) {
  const [previewDocument, setPreviewDocument] = useState<PreviewDocument | null>(null);
  const [leaseToken, setLeaseToken] = useState<string | null>(null);
  const binding = usePageConnection({
    artifactId, leaseToken, pageActions, pageData, projectId, versionId: version.version.id,
  });
  const typedFields = useMemo(() => ({artifactId, fields}), [artifactId, fields]);
  const {load: loadPageData} = pageData;
  const {confirmations} = pageActions;
  const openLink = useCallback((link: ReviewLink): void => {
    if (binding === null) openExternalLink(link);
    else confirmExternalLink(link, confirmations());
  }, [binding, confirmations]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<Error | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let current = true;
    void (async () => {
      try {
        // The declaration decides which hosts the page can use, so a page never
        // opens before Review knows it.
        const [html, resolvedBase, runtime] = await Promise.all([
          api.versionFile(
            projectId,
            artifactId,
            version.version.id,
            entry.path,
          ),
          versionLeaseBase(projectId, artifactId, version.version.id),
          loadPageData(),
        ]);
        if (current) {
          setLeaseToken(runtime.declaration === null
            ? null
            : new URL(resolvedBase).hostname.split(".", 1)[0] ?? null);
          setPreviewDocument({
            baseHref: documentBaseUrl(resolvedBase, entry.path),
            entryPath: entry.path,
            html,
          });
        }
      } catch (cause) {
        if (!current) return;
        setError(
          cause instanceof Error ? cause : new Error(t("Artifact preview failed.")),
        );
      } finally {
        if (current) setLoading(false);
      }
    })();
    return () => {
      current = false;
    };
  }, [artifactId, attempt, entry.path, loadPageData, projectId, version.version.id]);

  if (loading) {
    return (
      <PreviewState
        description={t("Reading {path} from the selected version.", {path: entry.path})}
        title={t("Loading preview")}
      />
    );
  }
  if (error !== null || previewDocument === null) {
    return (
      <TerminalPreviewState
        actions={actions}
        description={error === null ? t("The HTML document could not be loaded.") : errorText(error)}
        onRetry={canRetryPreview(error) ? () => {
          setError(null);
          setLoading(true);
          setAttempt((value) => value + 1);
        } : undefined}
        mediaType={entry.mediaType}
        path={entry.path}
        size={entry.size}
        title={t("Preview unavailable")}
      />
    );
  }
  return (
    <div className="as-html-preview">
      <MemberViewNotice session={pageData} />
      <PageDataRequest session={pageData} />
      <PageConfirmationRequest open={pageActions.confirmation} />
      {pageActions.motionActive ? <MotionNotice motion={pageActions.motion} /> : null}
      <ReviewDocumentFrame
        bindings={bindings}
        fragment={fragment}
        linkRelay
        onOpenLink={openLink}
        pageData={binding}
        pageReport={pageReport}
        previewDocument={previewDocument}
        title={t("{artifact} version {number}", {artifact: version.version.artifactId, number: version.version.number})}
        typedFields={typedFields}
      />
    </div>
  );
}

/**
 * Connect the first port that the page of one mounted preview offers, and
 * refuse each other one. Returns null for an artifact without a declaration.
 */
function usePageConnection({
  artifactId,
  leaseToken,
  pageActions,
  pageData: {asMember, requireConsent, withdraw},
  projectId,
  versionId,
}: {
  readonly artifactId: string;
  readonly leaseToken: string | null;
  readonly pageActions: PageActions;
  readonly pageData: PageDataSession;
  readonly projectId: string;
  readonly versionId: string;
}): PageDataBinding | null {
  const {comments, confirmations, motion, openPanel, publications} = pageActions;
  const closeRef = useRef<(() => void) | null>(null);
  useEffect(() => () => {
    closeRef.current?.();
    withdraw();
    confirmations().withdraw();
    motion.stop();
  }, [confirmations, motion, withdraw]);

  return useMemo(() => leaseToken === null ? null : {
    leaseToken,
    onConnect: (port) => {
      if (closeRef.current === null) {
        closeRef.current = connectReviewPage(
          port,
          {artifactId, asRole: asMember ? "member" : null, projectId, versionId},
          requireConsent,
          {comments, confirmations, motion, openPanel, publications},
        );
      } else {
        refusePort(port);
      }
    },
  }, [
    artifactId,
    asMember,
    comments,
    confirmations,
    leaseToken,
    motion,
    openPanel,
    projectId,
    publications,
    requireConsent,
    versionId,
  ]);
}

export function documentBaseUrl(versionBaseUrl: string, entryPath: string): string {
  const entryUrl = new URL(
    entryPath.split("/").map(encodeURIComponent).join("/"),
    versionBaseUrl,
  );
  return new URL(".", entryUrl).toString();
}

function canRetryPreview(error: Error | null): boolean {
  return !(error instanceof ApiError) || error.status >= 500 || error.status === 408 || error.status === 429;
}

function NativeMediaPreview({
  actions,
  artifactName,
  entry,
  kind,
  onProbe,
  source,
}: {
  readonly actions: PreviewActions;
  readonly artifactName: string;
  readonly entry: PreviewEntry;
  readonly kind: "image" | "video";
  readonly onProbe: () => Promise<void>;
  readonly source: string;
}) {
  const [status, setStatus] = useState<"error" | "loading" | "ready">("loading");
  const [retry, setRetry] = useState(0);
  const [actualSize, setActualSize] = useState(false);
  const [failure, setFailure] = useState<Error | null>(null);
  const mountedRef = useRef(true);
  const probeInFlightRef = useRef(false);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const accessibleName = `${artifactName} — ${entry.path}`;

  useEffect(() => () => {
    mountedRef.current = false;
    const video = videoRef.current;
    if (video !== null) {
      video.removeAttribute("src");
      video.load();
    }
  }, []);

  const handleMediaError = (): void => {
    if (probeInFlightRef.current) return;
    probeInFlightRef.current = true;
    void (async () => {
      try {
        await onProbe();
      } catch (caught) {
        if (mountedRef.current) {
          setFailure(caught instanceof Error ? caught : new Error(t("The file could not be loaded.")));
        }
      } finally {
        if (mountedRef.current) setStatus("error");
        probeInFlightRef.current = false;
      }
    })();
  };

  if (status === "error") {
    return (
      <TerminalPreviewState
        actions={actions}
        description={failure === null
          ? kind === "image"
            ? t("The browser couldn’t display this image. Try again or download the original file.")
            : t("The browser couldn’t display this video. Try again or download the original file.")
          : `${kind === "image"
            ? t("The server couldn’t deliver this image.")
            : t("The server couldn’t deliver this video.")} ${errorText(failure)}`}
        mediaType={entry.mediaType}
        onRetry={canRetryPreview(failure) ? () => {
          setRetry((current) => current + 1);
          setFailure(null);
          setStatus("loading");
        } : undefined}
        path={entry.path}
        size={entry.size}
        title={kind === "image" ? t("Image preview unavailable") : t("Video preview unavailable")}
      />
    );
  }
  const mediaSource = `${source}#preview-${retry}`;
  return (
    <div className="as-media-preview" data-kind={kind} data-status={status}>
      {kind === "image" ? (
        <>
          <div
            aria-label={t("Image preview")}
            className="as-image-viewport"
            data-actual={actualSize}
            role="region"
            tabIndex={actualSize ? 0 : -1}
          >
            <img
              alt={accessibleName}
              key={retry}
              onError={handleMediaError}
              onLoad={() => setStatus("ready")}
              src={mediaSource}
            />
          </div>
          {status === "ready" ? (
            <div aria-label={t("Image size")} className="as-image-sizing" role="group">
              <button aria-pressed={!actualSize} onClick={() => setActualSize(false)} type="button">{t("Fit")}</button>
              <button aria-pressed={actualSize} onClick={() => setActualSize(true)} type="button">{t("Actual size")}</button>
            </div>
          ) : null}
        </>
      ) : (
        <video
          aria-label={accessibleName}
          controls
          key={retry}
          onError={handleMediaError}
          onLoadedMetadata={() => setStatus("ready")}
          playsInline
          preload="metadata"
          ref={videoRef}
          src={mediaSource}
        />
      )}
      {status === "loading" ? (
        <div className="as-media-preview__loading" role="status">
          <span aria-hidden="true" className="as-preview-state__mark" />
          <strong>{t("Loading preview")}</strong>
          <small>{entry.path}</small>
        </div>
      ) : null}
    </div>
  );
}

export function mediaTypeEssence(mediaType: string): string {
  return mediaType.split(";", 1)[0]?.trim().toLowerCase() ?? "";
}

/** What each preview in its own chunk has for its loading and error states. */
interface LazyPreviewProps {
  readonly actions: PreviewActions;
  readonly entry: PreviewEntry;
}

/**
 * Some previews live in a chunk that loads only when such a file is shown, so
 * other previews never pay for them. The chunk is loaded by hand rather than
 * through Suspense, whose fallback throttling would hold a ready document back
 * for 300 ms.
 */
function lazyPreview<Props extends LazyPreviewProps>(
  load: () => Promise<ComponentType<Props>>,
  failureMessage: PlainMessage,
): ComponentType<Props> {
  let pending: Promise<ComponentType<Props>> | undefined;
  let loaded: ComponentType<Props> | null = null;

  return function LazyPreview(props: Props) {
    const [Preview, setPreview] = useState(() => loaded);
    const [failure, setFailure] = useState<Error | null>(null);
    const [attempt, setAttempt] = useState(0);

    useEffect(() => {
      if (Preview !== null) return undefined;
      let current = true;
      pending ??= load().then((component) => {
        loaded = component;
        return component;
      });
      void pending.then(
        (component) => {
          if (current) setPreview(() => component);
          return undefined;
        },
        (cause: unknown) => {
          pending = undefined;
          if (current) setFailure(cause instanceof Error ? cause : new Error(t(failureMessage)));
          return undefined;
        },
      );
      return () => {
        current = false;
      };
    }, [Preview, attempt]);

    if (Preview !== null) return <Preview {...props} />;
    if (failure !== null) {
      return (
        <TerminalPreviewState
          actions={props.actions}
          description={errorText(failure)}
          mediaType={props.entry.mediaType}
          onRetry={() => {
            setFailure(null);
            setAttempt((value) => value + 1);
          }}
          path={props.entry.path}
          size={props.entry.size}
          title={t("Preview unavailable")}
        />
      );
    }
    return (
      <PreviewState
        description={t("Reading {path} from the selected version.", {path: props.entry.path})}
        title={t("Loading preview")}
      />
    );
  };
}

/** Markdown views with their renderer, highlighter, and diagram support. */
const LazyMarkdownPreview = lazyPreview(
  async () => (await import("./markdown-preview.tsx")).MarkdownPreview,
  "Markdown preview could not load.",
);

/** The table and the text of a data file. */
const LazyDataFilePreview = lazyPreview(
  async () => (await import("./data-file-preview.tsx")).DataFilePreview,
  "The preview of this data file could not load.",
);
