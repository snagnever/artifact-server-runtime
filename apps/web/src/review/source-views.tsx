import {useId, useRef, useState, type KeyboardEvent, type ReactNode} from "react";

import {t} from "@/language/language";

import {useTabMarker} from "./use-tab-marker.ts";

/*
 * The views that the Markdown preview and the preview of data files share.
 * Both load them from their own lazy chunks.
 */

/** Lines per independently laid-out block of the Source view. */
const sourceChunkLines = 200;

/**
 * The original text, split on line boundaries into blocks the browser lays out
 * only near the viewport. A 1 MiB file opens without a long layout pause, and
 * the concatenated text is byte-for-byte the decoded source.
 */
export function SourceText({text}: {readonly text: string}) {
  const [chunks] = useState(() => {
    const blocks: {readonly lines: number; readonly start: number; readonly text: string}[] = [];
    let start = 0;
    while (start < text.length) {
      let end = start;
      let lines = 0;
      while (end < text.length && lines < sourceChunkLines) {
        const newline = text.indexOf("\n", end);
        end = newline === -1 ? text.length : newline + 1;
        lines += 1;
      }
      blocks.push({lines, start, text: text.slice(start, end)});
      start = end;
    }
    return blocks;
  });
  return (
    <pre className="as-markdown-source">
      <code>
        {chunks.map((chunk) => (
          <span
            className="as-markdown-source__chunk"
            key={chunk.start}
            style={{containIntrinsicBlockSize: `auto calc(${chunk.lines} * 1lh)`}}
          >
            {chunk.text}
          </span>
        ))}
      </code>
    </pre>
  );
}

/** A Preview and a Source tab over two panels of the same file. */
export function PreviewSourceViews({
  label,
  meta,
  onViewChange,
  preview,
  source,
  sourceView,
}: {
  readonly label: string;
  readonly meta: string;
  readonly onViewChange: (sourceView: boolean) => void;
  readonly preview: ReactNode;
  readonly source: ReactNode;
  readonly sourceView: boolean;
}) {
  const ids = useId();
  const tabsRef = useRef<HTMLDivElement | null>(null);
  const sourceTabRef = useRef<HTMLButtonElement | null>(null);
  const previewTabRef = useRef<HTMLButtonElement | null>(null);
  const previewTabId = `${ids}-preview-tab`;
  const sourceTabId = `${ids}-source-tab`;
  const previewPanelId = `${ids}-preview-panel`;
  const sourcePanelId = `${ids}-source-panel`;
  const onTabKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
    event.preventDefault();
    const showSource = event.key === "Home" ? false : event.key === "End" ? true : !sourceView;
    onViewChange(showSource);
    (showSource ? sourceTabRef : previewTabRef).current?.focus();
  };
  useTabMarker(tabsRef, sourceView ? "source" : "preview");
  return (
    <div className="as-markdown-preview" data-view={sourceView ? "source" : "preview"}>
      <div className="as-markdown-preview__toolbar">
        <div
          aria-label={label}
          className="as-tabs as-markdown-preview__tabs"
          onKeyDown={onTabKeyDown}
          ref={tabsRef}
          role="tablist"
        >
          <button
            aria-controls={previewPanelId}
            aria-selected={!sourceView}
            className="as-tab"
            data-active={!sourceView}
            id={previewTabId}
            onClick={() => onViewChange(false)}
            ref={previewTabRef}
            role="tab"
            tabIndex={sourceView ? -1 : 0}
            type="button"
          >
            {t("Preview")}
          </button>
          <button
            aria-controls={sourcePanelId}
            aria-selected={sourceView}
            className="as-tab"
            data-active={sourceView}
            id={sourceTabId}
            onClick={() => onViewChange(true)}
            ref={sourceTabRef}
            role="tab"
            tabIndex={sourceView ? 0 : -1}
            type="button"
          >
            {t("Source")}
          </button>
        </div>
        <span className="as-markdown-preview__meta" title={meta}>{meta}</span>
      </div>
      <div className="as-markdown-preview__panels">
        <div
          aria-labelledby={previewTabId}
          className="as-markdown-preview__panel"
          data-active={!sourceView}
          id={previewPanelId}
          inert={sourceView}
          role="tabpanel"
        >
          {preview}
        </div>
        {source === null ? null : (
          <div
            aria-labelledby={sourceTabId}
            className="as-markdown-preview__panel as-markdown-preview__panel--source"
            data-active={sourceView}
            id={sourcePanelId}
            inert={!sourceView}
            role="tabpanel"
            tabIndex={sourceView ? 0 : -1}
          >
            {source}
          </div>
        )}
      </div>
    </div>
  );
}
