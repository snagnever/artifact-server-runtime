import {useEffect, useState} from "react";

import {api, type ArtifactVersion} from "@/api/client";
import {plural, t} from "@/language/language";
import {errorText, formatBytes} from "@/lib/presentation";

import type {DataFileKind} from "./data-file-kind.ts";
import {
  csvDelimiter,
  decodeDataFile,
  readDelimitedTable,
  shownTableLimits,
  type DataFileText,
  type DelimitedTable,
} from "./data-file-text.ts";
import {
  PreviewState,
  TerminalPreviewState,
  type PreviewActions,
  type PreviewEntry,
} from "./review-document-frame.tsx";
import {PreviewSourceViews, SourceText} from "./source-views.tsx";

/** Review reads at most this part of a data file, from its start. */
const shownBytes = 1_048_576;

type LoadState =
  | {readonly status: "error"; readonly error: Error; readonly retry: boolean}
  | {readonly status: "loading"}
  | {
    readonly file: DataFileText;
    readonly status: "ready";
    readonly table: DelimitedTable | null;
  };

/**
 * A data file of one version: CSV and TSV as a table with its original text,
 * and JSON as its original text. React writes each value as text, so a value
 * with markup or a link stays text.
 */
export function DataFilePreview({
  actions,
  artifactId,
  entry,
  kind,
  projectId,
  version,
}: {
  readonly actions: PreviewActions;
  readonly artifactId: string;
  readonly entry: PreviewEntry;
  readonly kind: DataFileKind;
  readonly projectId: string;
  readonly version: ArtifactVersion;
}) {
  const [load, setLoad] = useState<LoadState>({status: "loading"});
  const [attempt, setAttempt] = useState(0);
  const [sourceView, setSourceView] = useState(false);
  const complete = entry.size <= shownBytes;
  const versionId = version.version.id;

  useEffect(() => {
    let current = true;
    setLoad({status: "loading"});
    void (async () => {
      let next: LoadState;
      try {
        // A range of an empty file does not exist.
        const bytes = entry.size === 0
          ? new Uint8Array()
          : await api.versionFileStart(projectId, artifactId, versionId, entry.path, shownBytes);
        next = readDataFile(bytes, complete, kind, entry.mediaType);
      } catch (cause) {
        next = {
          error: cause instanceof Error ? cause : new Error(t("The file could not be read.")),
          retry: true,
          status: "error",
        };
      }
      if (current) setLoad(next);
    })();
    return () => {
      current = false;
    };
  }, [artifactId, attempt, complete, entry.mediaType, entry.path, entry.size, kind, projectId, versionId]);

  if (load.status === "loading") {
    return (
      <PreviewState
        description={t("Reading {path} from the selected version.", {path: entry.path})}
        title={t("Loading preview")}
      />
    );
  }
  if (load.status === "error") {
    return (
      <TerminalPreviewState
        actions={actions}
        description={errorText(load.error)}
        mediaType={entry.mediaType}
        onRetry={load.retry ? () => setAttempt((value) => value + 1) : undefined}
        path={entry.path}
        size={entry.size}
        title={t("Preview unavailable")}
      />
    );
  }

  const {file, table} = load;
  const meta = `${entry.path} · ${formatBytes(entry.size)}`;
  const notes = [
    ...(complete ? [] : [t("This is only the first {size} of the file. Download it to read all of it.", {size: formatBytes(shownBytes)})]),
    ...(file.encoding === "Windows-1252"
      ? [t("This file is not UTF-8. Artifact Lib reads it as Windows-1252, so some characters can be wrong.")]
      : []),
  ];
  if (table === null) {
    return (
      <div className="as-markdown-preview">
        <div className="as-markdown-preview__toolbar as-data-file__toolbar">
          <span className="as-markdown-preview__meta" title={meta}>{meta}</span>
        </div>
        <div className="as-markdown-preview__panels">
          <div
            aria-label={t("File text")}
            className="as-markdown-preview__panel as-markdown-preview__panel--source"
            role="region"
            tabIndex={0}
          >
            <DataNotes notes={notes} />
            <SourceText text={file.text} />
          </div>
        </div>
      </div>
    );
  }
  return (
    <PreviewSourceViews
      label={t("Data file views")}
      meta={meta}
      onViewChange={setSourceView}
      preview={<DataTable name={entry.path} notes={notes} table={table} />}
      source={<><DataNotes notes={notes} /><SourceText text={file.text} /></>}
      sourceView={sourceView}
    />
  );
}

function readDataFile(
  bytes: Uint8Array,
  complete: boolean,
  kind: DataFileKind,
  mediaType: string,
): LoadState {
  const file = decodeDataFile(bytes, complete);
  if (file === null) {
    return {
      error: new Error(t("This file does not contain text. Download it to open it in a suitable app.")),
      retry: false,
      status: "error",
    };
  }
  if (kind === "text") return {file, status: "ready", table: null};
  const delimiter = mediaType.toLowerCase().startsWith("text/tab-separated-values")
    ? "\t"
    : csvDelimiter(file.text);
  return {
    file,
    status: "ready",
    table: readDelimitedTable(file.text, delimiter, complete, shownTableLimits),
  };
}

function DataNotes({notes}: {readonly notes: readonly string[]}) {
  return notes.map((note) => <p className="as-data-file__note" key={note}>{note}</p>);
}

function DataTable({name, notes, table}: {
  readonly name: string;
  readonly notes: readonly string[];
  readonly table: DelimitedTable;
}) {
  const {columnCount, header, rowCount, rows} = table;
  if (columnCount === 0) {
    return <PreviewState description={t("This file has no rows.")} title={t("Empty file")} />;
  }
  const columns = Array.from(
    {length: Math.min(columnCount, shownTableLimits.columns)},
    (_, index) => index,
  );
  const size = tableSize(rowCount, columnCount);
  const cut = rows.length < rowCount || columns.length < columnCount;
  return (
    <div
      aria-label={t("Table of {name}", {name})}
      className="as-data-file__scroll"
      role="region"
      tabIndex={0}
    >
      <DataNotes notes={notes} />
      <p className="as-data-file__note">
        {cut
          ? t("Showing the first {shown} of {size}. Source has the other values.", {
            shown: tableSize(rows.length, columns.length),
            size,
          })
          : `${size}.`}
      </p>
      <table className="as-data-table">
        <thead>
          <tr>
            <th aria-label={t("Row")} scope="col" />
            {columns.map((column) => <th key={column} scope="col">{header[column] ?? ""}</th>)}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, index) => (
            // The rows of an immutable file never change their order.
            // oxlint-disable-next-line react/no-array-index-key
            <tr key={index}>
              <th scope="row">{index + 1}</th>
              {columns.map((column) => <td key={column}>{row[column] ?? ""}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function tableSize(rows: number, columns: number): string {
  return t("{rows} and {columns}", {
    columns: plural(columns, "{count} column", "{count} columns"),
    rows: plural(rows, "{count} row", "{count} rows"),
  });
}
