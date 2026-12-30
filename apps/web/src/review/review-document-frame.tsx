import { useCallback, useEffect, useRef, useState } from "react";
import {ExternalLinkIcon} from "lucide-react";
import {Icon} from "@/components/icon";

import { api } from "@/api/client";
import {t} from "@/language/language";
import {formatBytes} from "@/lib/presentation";
import {
  frameMessageSchema,
  reviewProtocolVersion,
  type HostMessage,
  type PageBox,
  type ReviewSelection,
  type ReviewAnnotation,
  type ReviewLink,
} from "@/review-frame/protocol";
import type {ScrollDirection} from "@/review-frame/page-scroll";
import {holdPort, refusePort} from "@/page-runtime/protocol";

import {subscribeToAppearance} from "./app-appearance.ts";
import type {PageTypedFields} from "./page-typed-fields.ts";
import type {ThemeChoice} from "./review-theme.ts";
import type {PageReportBinding} from "./use-page-report.ts";

/*
 * The pieces every Review document surface shares: the isolated review frame
 * bridge and the loading and terminal states. HTML previews use them from the
 * main bundle; the Markdown preview uses them from its own lazy chunk.
 */

export interface PreviewDocument {
  /** Content base injected into authored HTML; null for generated documents. */
  readonly baseHref: string | null;
  readonly entryPath: string;
  readonly html: string;
}

export interface PreviewEntry {
  readonly mediaType: string;
  readonly path: string;
  readonly size: number;
}

export interface PreviewActions {
  readonly downloadUrl: string | null;
  readonly entryPath: string;
  readonly onViewFiles: () => void;
  readonly onOpenRawArtifact: () => void;
  readonly opening: boolean;
}

export interface PageSelection extends ReviewSelection {
  readonly path: string;
  readonly edit: (action: "clear" | "flash" | "remove" | "pick" | "stop", key?: string) => void;
}

/** What every annotated document surface shares with the Review shell. */
export interface ReviewFrameBindings {
  readonly annotateModeActive: boolean;
  readonly annotations: readonly ReviewAnnotation[];
  readonly isLight: boolean;
  /** The choice of the person, which the page also gets. */
  readonly pageTheme: ThemeChoice;
  readonly onAnnotateModeChange: (active: boolean) => void;
  /** The mark of a comment is now at this place in the window, or is not visible. */
  readonly onMarkPlace: (threadId: string, box: PageBox | null) => void;
  readonly onPageScroll: (direction: ScrollDirection) => void;
  readonly onSelectAnnotation: (threadId: string | null) => void;
  readonly onSelectionChange: (selection: PageSelection | null) => void;
  /** The selected part of the page is now at this place in the window. */
  readonly onSelectionPlace: (box: PageBox) => void;
  /** Each new number moves the keyboard to a passage of the page, in Comment mode. */
  readonly passageRequest: number;
  readonly selectionRequest: number;
  readonly onUnanchoredChange: (threadIds: readonly string[]) => void;
  readonly readOnly: boolean;
  readonly selectedThreadId: string | null;
}

/** Lets one mounted page connect to the documents of its artifact. */
export interface PageDataBinding {
  /**
   * The host label of the preview lease. The frame then loads content from this
   * lease only, so the page cannot send documents to another host.
   */
  readonly leaseToken: string;
  /** Receives each port that the page offers. */
  readonly onConnect: (port: MessagePort) => void;
}

/** Keeps the `#name` of the page and of the address of Review the same. */
export interface PageFragment {
  readonly onChange: (fragment: string) => void;
  readonly value: string;
}

/** Keeps what the person typed when a new version of this page opens. */
export interface TypedFieldsBinding {
  readonly artifactId: string;
  readonly fields: PageTypedFields;
}

/** Mint a lease for exactly this version and return its content base. */
export async function versionLeaseBase(
  projectId: string,
  artifactId: string,
  versionId: string,
): Promise<string> {
  const lease = await api.previewLease(projectId, artifactId, versionId);
  if (lease.versionId !== versionId) {
    throw new Error(t("The preview lease resolved a different version."));
  }
  return lease.baseUrl;
}

/**
 * The isolated review frame for one prepared document: it relays annotation
 * state in both directions. The frame may mount before its document is ready
 * (`previewDocument` null), so it loads in parallel with rendering and stays
 * hidden until initialised. `suspended` keeps the frame mounted and painted
 * (so returning to it is instant) while annotation is paused, as it is when
 * Markdown Source is showing.
 */
export function ReviewDocumentFrame({
  bindings,
  fragment = null,
  linkRelay = false,
  onOpenLink,
  pageData = null,
  pageReport = null,
  previewDocument,
  suspended = false,
  title,
  typedFields = null,
}: {
  readonly bindings: ReviewFrameBindings;
  readonly fragment?: PageFragment | null;
  readonly linkRelay?: boolean;
  readonly onOpenLink?: (link: ReviewLink) => void;
  /** "picture" shows the page before its data comes, and gives it no data. */
  readonly pageData?: PageDataBinding | "picture" | null;
  readonly pageReport?: PageReportBinding | null;
  readonly previewDocument: PreviewDocument | null;
  readonly suspended?: boolean;
  readonly title: string;
  readonly typedFields?: TypedFieldsBinding | null;
}) {
  const {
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
  } = bindings;
  const [frameReady, setFrameReady] = useState(false);
  const frameRef = useRef<HTMLIFrameElement | null>(null);
  const initialisedRef = useRef(false);
  const pageFragmentRef = useRef("");
  const active = annotateModeActive && !suspended;
  const entryPath = previewDocument?.entryPath ?? null;

  /** The window has the frame at some distance from its edges. */
  const boxInWindow = useCallback((box: PageBox): PageBox => {
    const place = frameRef.current?.getBoundingClientRect();
    return {...box, left: box.left + (place?.left ?? 0), top: box.top + (place?.top ?? 0)};
  }, []);
  const postToFrame = useCallback((
    message: HostMessage,
    transfer: Transferable[] = [],
  ): void => {
    const frame = frameRef.current?.contentWindow;
    if (frame === null || frame === undefined) return;
    frame.postMessage(message, window.location.origin, transfer);
  }, []);

  useEffect(() => typedFields?.fields.connect((port) =>
    postToFrame({type: "as-review-read-fields", v: reviewProtocolVersion}, [port])
  ), [postToFrame, typedFields]);

  useEffect(() => {
    const onMessage = (event: MessageEvent<unknown>): void => {
      if (event.source !== frameRef.current?.contentWindow) return;
      if (event.origin !== window.location.origin) return;
      const parsed = frameMessageSchema.safeParse(event.data);
      if (!parsed.success) return;
      const message = parsed.data;
      if (message.type === "as-review-ready") {
        setFrameReady(true);
        return;
      }
      if (message.type === "as-review-data-connect") {
        const [port] = event.ports;
        if (port === undefined) return;
        if (pageData === null) refusePort(port);
        else if (pageData === "picture") holdPort(port);
        else pageData.onConnect(port);
        return;
      }
      if (message.type === "as-review-select") {
        if (message.threadId === null || annotations.some((item) =>
          item.threadId === message.threadId && item.anchor !== null
        )) onSelectAnnotation(message.threadId);
        return;
      }
      if (message.type === "as-review-mark-place") {
        onMarkPlace(message.threadId, message.box === null ? null : boxInWindow(message.box));
        return;
      }
      if (message.type === "as-review-unanchored") {
        onUnanchoredChange(message.threadIds);
        return;
      }
      if (message.type === "as-review-fragment") {
        pageFragmentRef.current = message.fragment;
        fragment?.onChange(message.fragment);
        return;
      }
      if (message.type === "as-review-page-scroll") {
        if (!suspended) onPageScroll(message.direction);
        return;
      }
      if (message.type === "as-review-page-error") {
        if (entryPath !== null) pageReport?.onError(entryPath, message.error);
        return;
      }
      if (message.type === "as-review-open-link") {
        if (linkRelay && !suspended) onOpenLink?.(message.link);
        return;
      }
      if (readOnly || suspended || entryPath === null || !initialisedRef.current) return;
      if (message.type === "as-review-annotate-mode-request") {
        onAnnotateModeChange(message.active);
        return;
      }
      if (message.type === "as-review-selection-place") {
        onSelectionPlace(boxInWindow(message.box));
        return;
      }
      const selection = message.selection;
      onSelectionChange(selection === null ? null : {
        ...selection,
        edit: (action, key) => postToFrame({
          action, key, serial: selection.serial, type: "as-review-edit-selection", v: reviewProtocolVersion,
        }),
        path: entryPath,
      });
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [
    annotations,
    boxInWindow,
    entryPath,
    fragment,
    linkRelay,
    onAnnotateModeChange,
    onMarkPlace,
    onOpenLink,
    onPageScroll,
    onSelectAnnotation,
    onSelectionChange,
    onSelectionPlace,
    onUnanchoredChange,
    pageData,
    pageReport,
    postToFrame,
    readOnly,
    suspended,
  ]);

  useEffect(() => {
    if (!frameReady || previewDocument === null || initialisedRef.current) return;
    initialisedRef.current = true;
    pageFragmentRef.current = fragment?.value ?? "";
    pageReport?.onOpen(previewDocument.entryPath);
    postToFrame({
      annotateModeActive: active,
      annotations: [...annotations],
      baseHref: previewDocument.baseHref,
      connectsData: pageData !== null,
      entryPath: previewDocument.entryPath,
      fragment: pageFragmentRef.current,
      html: previewDocument.html,
      isLight,
      linkRelay,
      pageTheme,
      readOnly,
      themeTokens: reviewThemeTokens(),
      typedFields: [...typedFields?.fields.take({
        artifactId: typedFields.artifactId,
        path: previewDocument.entryPath,
      }) ?? []],
      type: "as-review-init",
      v: reviewProtocolVersion,
    });
    if (selectedThreadId !== null) {
      postToFrame({threadId: selectedThreadId, type: "as-review-focus", v: reviewProtocolVersion});
    }
  }, [active, annotations, fragment, frameReady, isLight, linkRelay, pageData, pageReport, pageTheme, postToFrame, previewDocument, readOnly, selectedThreadId, typedFields]);

  // The person can change the name in the address of Review.
  const wantedFragment = fragment?.value ?? null;
  useEffect(() => {
    if (!initialisedRef.current || wantedFragment === null) return;
    if (wantedFragment === pageFragmentRef.current) return;
    pageFragmentRef.current = wantedFragment;
    postToFrame({
      fragment: wantedFragment,
      type: "as-review-set-fragment",
      v: reviewProtocolVersion,
    });
  }, [postToFrame, wantedFragment]);

  useEffect(() => {
    if (!initialisedRef.current) return;
    postToFrame({
      active,
      type: "as-review-annotate-mode",
      v: reviewProtocolVersion,
    });
  }, [active, postToFrame]);

  const answeredPassageRequest = useRef(passageRequest);
  useEffect(() => {
    if (!active || !frameReady || answeredPassageRequest.current === passageRequest) return;
    answeredPassageRequest.current = passageRequest;
    frameRef.current?.focus();
    postToFrame({type: "as-review-choose-passage", v: reviewProtocolVersion});
  }, [active, frameReady, passageRequest, postToFrame]);

  useEffect(() => {
    if (!initialisedRef.current) return undefined;
    let frame = 0;
    const send = () => {
      window.cancelAnimationFrame(frame);
      frame = window.requestAnimationFrame(() => {
        postToFrame({
          isLight,
          pageTheme,
          themeTokens: reviewThemeTokens(),
          type: "as-review-theme",
          v: reviewProtocolVersion,
        });
      });
    };
    send();
    const unsubscribe = subscribeToAppearance(send);
    return () => {
      unsubscribe();
      window.cancelAnimationFrame(frame);
    };
  }, [isLight, pageTheme, postToFrame]);

  useEffect(() => {
    if (!initialisedRef.current) return;
    postToFrame({
      annotations: [...annotations],
      type: "as-review-annotations",
      v: reviewProtocolVersion,
    });
  }, [annotations, postToFrame]);

  useEffect(() => {
    if (!initialisedRef.current) return;
    postToFrame({
      threadId: selectedThreadId,
      type: "as-review-focus",
      v: reviewProtocolVersion,
    });
  }, [postToFrame, selectedThreadId, selectionRequest]);

  // Chromium continues to read aloud after the frame of the page is gone.
  useEffect(() => () => {
    if ("speechSynthesis" in window) window.speechSynthesis.cancel();
  }, []);

  return (
    <iframe
      className="as-artifact-frame"
      data-opened={frameReady && previewDocument !== null}
      data-pending={previewDocument === null}
      ref={frameRef}
      src={pageData === null || pageData === "picture"
        ? "/review-frame"
        : `/review-frame?dataLease=${encodeURIComponent(pageData.leaseToken)}`}
      title={title}
    />
  );
}

function reviewThemeTokens() {
  const style = getComputedStyle(document.documentElement);
  const value = (name: string): string => style.getPropertyValue(name).trim();
  return {
    "--accent": value("--as-surface-raised"),
    "--accent-foreground": value("--as-text"),
    "--background": value("--as-surface"),
    "--border": value("--as-border"),
    "--card": value("--as-surface"),
    "--card-foreground": value("--as-text"),
    "--code-bg": value("--as-canvas"),
    "--destructive": value("--as-love"),
    "--destructive-foreground": value("--as-canvas"),
    "--focus-highlight": value("--as-iris-soft"),
    "--font-mono": '"IBM Plex Mono", ui-monospace, monospace',
    "--font-sans": '"Figtree Variable", ui-sans-serif, sans-serif',
    "--foreground": value("--as-text"),
    "--input": value("--as-border"),
    "--muted": value("--as-surface-raised"),
    "--muted-foreground": value("--as-subtle"),
    "--popover": value("--as-surface-raised"),
    "--popover-foreground": value("--as-text"),
    "--primary": value("--as-action"),
    "--primary-foreground": value("--as-on-action"),
    "--radius": "0.75rem",
    "--ring": value("--as-iris"),
    "--secondary": value("--as-foam"),
    "--secondary-foreground": value("--as-canvas"),
    "--success": value("--as-pine"),
    "--success-foreground": value("--as-canvas"),
    "--warning": value("--as-gold"),
    "--warning-foreground": value("--as-canvas"),
  };
}

export function TerminalPreviewState({
  actions,
  description,
  mediaType,
  onRetry,
  path,
  size,
  title,
}: {
  readonly actions: PreviewActions;
  readonly description: string;
  readonly mediaType: string;
  readonly onRetry?: (() => void) | undefined;
  readonly path: string;
  readonly size: number | null;
  readonly title: string;
}) {
  return (
    <div className="as-preview-state as-preview-state--terminal" data-tone="error" role="alert">
      <h3>{title}</h3>
      <p>{description}</p>
      <dl className="as-preview-state__details">
        <div><dt>{t("Path")}</dt><dd><code>{path}</code></dd></div>
        {size === null ? null : <div><dt>{t("Type")}</dt><dd><code>{mediaType}</code></dd></div>}
        {size === null ? null : (
          <div><dt>{t("Size")}</dt><dd>{formatBytes(size)}</dd></div>
        )}
      </dl>
      <div className="as-preview-state__actions">
        {onRetry === undefined ? null : (
          <button className="as-button as-button--primary" onClick={onRetry} type="button">{t("Retry preview")}</button>
        )}
        {actions.downloadUrl === null ? (
          <button className="as-button as-button--primary" onClick={actions.onViewFiles} type="button">{t("View files")}</button>
        ) : (
          <a
            className={onRetry === undefined ? "as-button as-button--primary" : "as-button as-button--secondary"}
            download
            href={actions.downloadUrl}
          >
            {t("Download file")}
          </a>
        )}
        <button
          aria-description={t("Opens the entry file {path} in a new tab without the controls of Artifact Lib", {path: actions.entryPath})}
          className="as-button"
          disabled={actions.opening}
          onClick={actions.onOpenRawArtifact}
          title={t("Open the entry file in a new tab")}
          type="button"
        >
          <Icon icon={ExternalLinkIcon} />
          {actions.opening ? t("Opening…") : t("Open without the bar")}
          {actions.entryPath === path ? null : <span>({actions.entryPath})</span>}
        </button>
      </div>
    </div>
  );
}

export function PreviewState({
  description,
  title,
}: {
  readonly description: string;
  readonly title: string;
}) {
  return (
    <div className="as-preview-state" role="status">
      <span aria-hidden="true" className="as-preview-state__mark" />
      <h3>{title}</h3>
      <p>{description}</p>
    </div>
  );
}
