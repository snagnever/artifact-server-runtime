import {
  HtmlViewer,
  type Annotation,
  type HtmlDraft,
  type ViewerHandle,
} from "@plannotator/ui/components/html-viewer";
import { useCallback, useEffect, useRef, useState } from "react";
import { z } from "zod";

import { viewerNames } from "@/components/comments/element-names";
import { t } from "@/language/language";
import { useLanguage } from "@/language/use-language";
import { refusePort } from "@/page-runtime/protocol";

import { withBaseHref } from "./base-href.ts";
import {fragmentMessageType, setFragmentPrefix} from "./page-fragment.ts";
import {lineInFile, pageErrorMessageType} from "./page-errors.ts";
import { readFieldsMessageType } from "./page-fields.ts";
import {
  choosePassageMessage,
  keyboardPassagesPrefix,
  passageChosenMessageType,
} from "./page-keyboard-passages.ts";
import {followMarkPrefix, markPlaceMessageType} from "./page-mark-place.ts";
import {scrollMessageType} from "./page-scroll.ts";
import {setThemePrefix} from "./page-theme.ts";
import {
  fragmentSchema,
  hostMessageSchema,
  pageBoxSchema,
  pageConnectSchema,
  reviewAnchorFrom,
  reviewLinkSchema,
  reviewProtocolVersion,
  scrollDirectionSchema,
  type FrameMessage,
  type PageBox,
  type PageError,
  type ReviewAnnotation,
  type ReviewInit,
  type ReviewTheme,
} from "./protocol.ts";

/**
 * A generated document, such as Markdown, asks the viewer for the theme of
 * Review. It paints its own background. `HtmlViewer` reads the same tag.
 */
const reviewThemeTag = /<meta\b[^>]*\bname\s*=\s*["']?plannotator-theme\b[^>]*>/iu;

interface ReviewSession {
  readonly annotateModeActive: boolean;
  readonly annotations: Annotation[];
  readonly entryPath: string;
  /** Whether the page has the white canvas of a browser tab. */
  readonly hasPageCanvas: boolean;
  readonly html: string;
  readonly linkRelay: boolean;
  readonly readOnly: boolean;
  readonly supportsAnnotateMode: boolean;
}

/** The click on a link that a document reports from its opaque sandbox. */
const documentLinkSchema = z.object({
  kind: z.enum(["external", "path"]),
  target: z.string(),
  type: z.literal("as-document-link"),
}).strict();

/** The `#name` that a page reports from its opaque sandbox. */
const pageFragmentSchema = z.object({
  fragment: fragmentSchema,
  type: z.literal(fragmentMessageType),
}).strict();

/** The direction in which the person moves a page. */
const pageScrollSchema = z.object({
  direction: scrollDirectionSchema,
  type: z.literal(scrollMessageType),
}).strict();

/** What the viewer reports when the person selects a part of the page, and after each scroll. */
const selectionPlaceSchema = z.object({
  rect: pageBoxSchema,
  type: z.enum(["plannotator-bridge-selection", "plannotator-bridge-selection-rect"]),
});

/** Where the page shows the mark of the comment that this frame follows. */
const markPlaceSchema = z.object({
  id: z.string().min(1),
  rect: pageBoxSchema.nullable(),
  type: z.literal(markPlaceMessageType),
}).strict();

/** The viewer in the page can draw marks. It says this one time for each document. */
const viewerReadySchema = z.object({type: z.literal("plannotator-bridge-ready")});

/** The next comment on the page comes from the keyboard. */
const passageChosenSchema = z.object({type: z.literal(passageChosenMessageType)}).strict();

/** An error that a page reports from its opaque sandbox. */
const pageErrorMessageSchema = z.object({
  kind: z.enum(["blocked", "resource", "script"]),
  line: z.number().int().nonnegative(),
  message: z.string().max(2_000),
  source: z.string().max(2_000),
  type: z.literal(pageErrorMessageType),
}).strict();

/** What an error needs from the document that the host sent. */
interface PageFile {
  readonly baseHref: string | null;
  readonly html: string;
}

/**
 * Give an error the words of the version: a file has its path in the folder of
 * the page, because the address of the content host is temporary and private.
 */
function pageErrorFrom(
  {kind, line, message, source}: z.infer<typeof pageErrorMessageSchema>,
  {baseHref, html}: PageFile,
): PageError {
  const withPaths = (text: string): string =>
    baseHref === null
      ? text
      : text.replaceAll(baseHref, "").replaceAll(new URL(baseHref).origin, "");
  const inPage = source === "" || source.startsWith("about:srcdoc");
  const rendered = document.querySelector("iframe")?.srcdoc ?? "";
  return {
    kind,
    line: inPage ? lineInFile(rendered, html, line) : line === 0 ? null : line,
    message: withPaths(message),
    source: inPage ? null : withPaths(source),
  };
}

/** Project one host thread into the record the viewer paints and numbers. */
function toAnnotation(review: ReviewAnnotation): Annotation {
  const annotation: Annotation = {
    blockId: "",
    createdA: 0,
    endOffset: 0,
    id: review.threadId,
    originalText: review.anchor?.originalText ?? "",
    startOffset: 0,
    text: review.body,
    type: review.anchor === null ? "GLOBAL_COMMENT" : "COMMENT",
  };
  const anchor = review.anchor;
  if (anchor === null) return annotation;
  if (anchor.htmlAnchor !== null) annotation.htmlAnchor = anchor.htmlAnchor;
  if (anchor.htmlAdditionalTargets !== undefined) {
    annotation.htmlAdditionalTargets = anchor.htmlAdditionalTargets;
  }
  return annotation;
}

/** Move a box of the page to its place in this frame. */
function boxInFrame(rect: PageBox): PageBox {
  const page = document.querySelector("iframe")?.getBoundingClientRect();
  return {...rect, left: rect.left + (page?.left ?? 0), top: rect.top + (page?.top ?? 0)};
}

/** Ask the page to report the place of the mark of one comment, or of none. */
function followMark(threadId: string | null): void {
  document.querySelector("iframe")?.contentWindow
    ?.postMessage(`${followMarkPrefix}${threadId ?? ""}`, "*");
}

/** Whether a message came from the document that the viewer renders. */
function cameFromViewer(event: MessageEvent<unknown>): boolean {
  return event.origin === "null"
    && Array.from(document.querySelectorAll("iframe"))
      .some((frame) => frame.contentWindow === event.source);
}

function sessionFrom(init: ReviewInit, connectionKey: string | null): ReviewSession {
  return {
    annotateModeActive: init.annotateModeActive ?? true,
    annotations: init.annotations.map(toAnnotation),
    entryPath: init.entryPath,
    hasPageCanvas: !reviewThemeTag.test(init.html),
    html: withBaseHref(init.html, init.baseHref, connectionKey, init.typedFields ?? [], init.fragment, init.pageTheme),
    linkRelay: init.linkRelay ?? false,
    readOnly: init.readOnly,
    supportsAnnotateMode: init.annotateModeActive !== undefined,
  };
}

/** Adopt the host's palette so the viewer chrome and the sandbox agree. */
function applyTheme(theme: ReviewInit | ReviewTheme): void {
  const root = document.documentElement;
  for (const [token, value] of Object.entries(theme.themeTokens)) {
    root.style.setProperty(token, value);
  }
  root.classList.toggle("light", theme.isLight);
}

/**
 * The review frame: a same-origin document whose only job is to host
 * `@plannotator/ui`'s sandboxed HTML annotation surface and relay its events
 * to the application shell. It holds no credential, makes no request, and
 * learns everything it renders from one validated `as-review-init` message.
 */
export function ReviewFrame(): React.ReactNode {
  const {language} = useLanguage();
  const [session, setSession] = useState<ReviewSession | null>(null);
  const [selectedThreadId, setSelectedThreadId] = useState<string | null>(null);
  const viewerRef = useRef<ViewerHandle | null>(null);
  const draftRef = useRef<HtmlDraft | null>(null);
  const selectedRef = useRef<string | null>(null);
  const paintedIdsRef = useRef<ReadonlySet<string>>(new Set<string>());
  const connectionKeyRef = useRef<string | null>(null);
  /** How many times the document of the viewer was ready. */
  const [viewerLoads, setViewerLoads] = useState(0);
  /** How many times the host moved the keyboard to a passage. */
  const [passageRequests, setPassageRequests] = useState(0);
  const answeredPassageRequests = useRef(0);
  const passageChosen = useRef(false);
  const keyboardSerial = useRef<number | null>(null);
  const pageFileRef = useRef<PageFile>({baseHref: null, html: ""});

  const send = useCallback((
    message: FrameMessage,
    transfer: readonly Transferable[] = [],
  ): void => {
    window.parent.postMessage(message, window.location.origin, [...transfer]);
  }, []);

  useEffect(() => {
    // Framed by the application shell or nothing: a top-level review frame has
    // no host to authenticate against, so it never listens and never speaks.
    const framed = window.parent !== window;
    const onMessage = (event: MessageEvent<unknown>): void => {
      if (event.source !== window.parent) return;
      if (event.origin !== window.location.origin) return;
      const parsed = hostMessageSchema.safeParse(event.data);
      if (!parsed.success) return;
      const message = parsed.data;
      if (message.type === "as-review-init") {
        applyTheme(message);
        paintedIdsRef.current = new Set(
          message.annotations.filter((item) => item.anchor !== null).map((item) => item.threadId),
        );
        pageFileRef.current = {baseHref: message.baseHref, html: message.html};
        connectionKeyRef.current = message.connectsData === true
          ? crypto.randomUUID()
          : null;
        setSession(sessionFrom(message, connectionKeyRef.current));
        return;
      }
      if (message.type === "as-review-theme") {
        applyTheme(message);
        document.querySelector("iframe")?.contentWindow
          ?.postMessage(`${setThemePrefix}${message.pageTheme}`, "*");
        return;
      }
      if (message.type === "as-review-annotations") {
        const annotations = message.annotations.map(toAnnotation);
        setSession((current) =>
          current === null ? current : {...current, annotations}
        );
        return;
      }
      if (message.type === "as-review-annotate-mode") {
        setSession((current) =>
          current === null
            ? current
            : {...current, annotateModeActive: message.active}
        );
        return;
      }
      if (message.type === "as-review-edit-selection") {
        const draft = draftRef.current;
        if (draft === null || draft.serial !== message.serial) return;
        if (message.action === "clear") viewerRef.current?.cancelDraft();
        else if (message.key !== undefined && draft.targets.some(({key}) => key === message.key)) {
          if (message.action === "remove") viewerRef.current?.removeDraftTarget(message.key);
          else if (message.action === "flash") viewerRef.current?.flashDraftTarget(message.key);
          else viewerRef.current?.pickDraftTarget(message.key, message.action === "pick");
        }
        return;
      }
      if (message.type === "as-review-set-fragment") {
        document.querySelector("iframe")?.contentWindow
          ?.postMessage(`${setFragmentPrefix}${message.fragment}`, "*");
        return;
      }
      if (message.type === "as-review-choose-passage") {
        setPassageRequests((current) => current + 1);
        return;
      }
      if (message.type === "as-review-read-fields") {
        const [port] = event.ports;
        const page = document.querySelector("iframe")?.contentWindow ?? null;
        if (port === undefined || page === null) return;
        page.postMessage(readFieldsMessageType, "*", [port]);
        return;
      }
      if (message.threadId !== null && message.threadId === selectedRef.current) {
        viewerRef.current?.scrollToAnnotation(message.threadId);
      }
      selectedRef.current = message.threadId;
      setSelectedThreadId(message.threadId);
    };
    if (framed) {
      window.addEventListener("message", onMessage);
      send({type: "as-review-ready", v: reviewProtocolVersion});
    }
    return () => {
      window.removeEventListener("message", onMessage);
    };
  }, [send]);

  // The page that this frame mounted offers one port. The key separates it from
  // a page that the preview navigated to, which has the same window. A nested
  // page has another window. This frame never reads a message from the port.
  useEffect(() => {
    const onMessage = (event: MessageEvent<unknown>): void => {
      const [port] = event.ports;
      if (port === undefined) return;
      const connect = pageConnectSchema.safeParse(event.data);
      if (!connect.success) return;
      if (connect.data.key === connectionKeyRef.current && cameFromViewer(event)) {
        send({type: "as-review-data-connect", v: reviewProtocolVersion}, [port]);
      } else {
        refusePort(port);
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [send]);

  useEffect(() => {
    const onMessage = (event: MessageEvent<unknown>): void => {
      if (!cameFromViewer(event)) return;
      const failed = pageErrorMessageSchema.safeParse(event.data);
      if (failed.success) {
        send({
          error: pageErrorFrom(failed.data, pageFileRef.current),
          type: "as-review-page-error",
          v: reviewProtocolVersion,
        });
        return;
      }
      const scrolled = pageScrollSchema.safeParse(event.data);
      if (scrolled.success) {
        send({direction: scrolled.data.direction, type: "as-review-page-scroll", v: reviewProtocolVersion});
        return;
      }
      const placed = selectionPlaceSchema.safeParse(event.data);
      if (placed.success) {
        send({box: boxInFrame(placed.data.rect), type: "as-review-selection-place", v: reviewProtocolVersion});
        return;
      }
      const marked = markPlaceSchema.safeParse(event.data);
      if (marked.success) {
        const {id, rect} = marked.data;
        // A late report can be about the comment before this one.
        if (id !== selectedRef.current) return;
        send({
          box: rect === null ? null : boxInFrame(rect),
          threadId: id,
          type: "as-review-mark-place",
          v: reviewProtocolVersion,
        });
        return;
      }
      if (viewerReadySchema.safeParse(event.data).success) {
        followMark(selectedRef.current);
        setViewerLoads((current) => current + 1);
        return;
      }
      if (passageChosenSchema.safeParse(event.data).success) {
        passageChosen.current = true;
        return;
      }
      const parsed = pageFragmentSchema.safeParse(event.data);
      if (!parsed.success) return;
      send({fragment: parsed.data.fragment, type: "as-review-fragment", v: reviewProtocolVersion});
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [send]);

  // A Markdown document or an HTML page can report a link. Every relayed link
  // is validated here and again by the host before it is opened or selected.
  const linkRelay = session?.linkRelay ?? false;
  useEffect(() => {
    if (!linkRelay) return undefined;
    const onMessage = (event: MessageEvent<unknown>): void => {
      if (!cameFromViewer(event)) return;
      const parsed = documentLinkSchema.safeParse(event.data);
      if (!parsed.success) return;
      const link = reviewLinkSchema.safeParse(parsed.data.kind === "external"
        ? {href: parsed.data.target, kind: "external"}
        : {kind: "path", path: parsed.data.target});
      if (!link.success) return;
      send({link: link.data, type: "as-review-open-link", v: reviewProtocolVersion});
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [linkRelay, send]);

  useEffect(() => followMark(selectedThreadId), [selectedThreadId]);

  useEffect(() => {
    if (viewerLoads === 0) return;
    document.querySelector("iframe")?.contentWindow
      ?.postMessage({names: viewerNames(), type: "plannotator-bridge-set-element-names"}, "*");
  }, [language, viewerLoads]);

  // The effects of the viewer run first, so it is in Comment mode before the
  // keyboard moves to a passage.
  const choosesPassages = session !== null && session.annotateModeActive && !session.readOnly;
  useEffect(() => {
    const page = document.querySelector("iframe");
    if (viewerLoads === 0 || page === null) return;
    page.contentWindow?.postMessage(`${keyboardPassagesPrefix}${choosesPassages ? "on" : "off"}`, "*");
    if (!choosesPassages || answeredPassageRequests.current === passageRequests) return;
    answeredPassageRequests.current = passageRequests;
    page.focus();
    page.contentWindow?.postMessage(choosePassageMessage, "*");
  }, [choosesPassages, passageRequests, viewerLoads]);

  // The viewer paints marks for its initial prop set when the bridge reports
  // ready. Reconcile subsequent changes by id, including resolved threads.
  const annotations = session?.annotations;
  useEffect(() => {
    const viewer = viewerRef.current;
    if (viewer === null || annotations === undefined) return;
    const painted = paintedIdsRef.current;
    const placed = annotations.filter((annotation) => annotation.type !== "GLOBAL_COMMENT");
    const next = new Set(placed.map((annotation) => annotation.id));
    for (const id of painted) {
      if (!next.has(id)) viewer.removeHighlight(id);
    }
    const added = placed.filter(
      (annotation) => !painted.has(annotation.id),
    );
    if (added.length > 0) viewer.applySharedAnnotations(added);
    paintedIdsRef.current = next;
  }, [annotations]);

  const handleDraft = useCallback((draft: HtmlDraft | null): void => {
    if (draft === null && draftRef.current === null) return;
    draftRef.current = draft;
    if (draft !== null && passageChosen.current) keyboardSerial.current = draft.serial;
    passageChosen.current = false;
    send({
      selection: draft === null ? null : {
        anchor: reviewAnchorFrom(
          draft.text,
          draft.anchor ?? undefined,
          draft.targets.slice(1).map(({anchor, label, text}) => {
            if (anchor !== null && label !== undefined) return {anchor, label, text};
            if (anchor !== null) return {anchor, text};
            if (label !== undefined) return {label, text};
            return {text};
          }),
        ),
        byKeyboard: draft.serial === keyboardSerial.current,
        draftPositions: draft.targets.map(({draftPosition}) => draftPosition ?? null),
        keys: draft.targets.map(({key}) => key),
        label: draft.targets[0]?.label,
        serial: draft.serial,
      },
      type: "as-review-selection",
      v: reviewProtocolVersion,
    });
  }, [send]);

  const handleSelect = useCallback((threadId: string | null): void => {
    selectedRef.current = threadId;
    setSelectedThreadId(threadId);
    send({threadId, type: "as-review-select", v: reviewProtocolVersion});
  }, [send]);

  const handleUnanchored = useCallback((threadIds: string[]): void => {
    send({threadIds, type: "as-review-unanchored", v: reviewProtocolVersion});
  }, [send]);

  const requestAnnotateMode = useCallback((active: boolean): void => {
    send({
      active,
      type: "as-review-annotate-mode-request",
      v: reviewProtocolVersion,
    });
  }, [send]);

  if (session === null) {
    return (
      <p className="p-4 text-sm text-muted-foreground" role="status">
        {t("Waiting for the artifact to load.")}
      </p>
    );
  }

  return (
    <div className="as-review-page" data-page-canvas={session.hasPageCanvas}>
      <HtmlViewer
        annotateModeActive={session.annotateModeActive}
        annotations={session.annotations}
        fullViewport
        hideControls
        inputMethod="pinpoint"
        mode="comment"
        onDraftChange={handleDraft}
        onAnnotateModeExit={session.supportsAnnotateMode
          ? () => requestAnnotateMode(false)
          : undefined}
        onAnnotateModeToggle={session.supportsAnnotateMode
          ? () => requestAnnotateMode(!session.annotateModeActive)
          : undefined}
        onSelectAnnotation={handleSelect}
        onUnanchoredChange={handleUnanchored}
        rawHtml={session.html}
        readOnly={session.readOnly}
        ref={viewerRef}
        selectedAnnotationId={selectedThreadId}
        title={t("Artifact review: {path}", {path: session.entryPath})}
      />
    </div>
  );
}
