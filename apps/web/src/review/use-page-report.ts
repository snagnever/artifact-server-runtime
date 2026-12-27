import {useEffect, useMemo, useState} from "react";

import {api, type ReportedPageError} from "@/api/client";
import type {PageError} from "@/review-frame/protocol";

/** How long Review waits for more errors before it sends the report. */
const reportDelayMilliseconds = 1_500;
const maximumErrors = 20;
const maximumCharacters = 500;

/** Receives what occurs in the page of one mounted preview. */
export interface PageReportBinding {
  readonly onError: (path: string, error: PageError) => void;
  readonly onOpen: (path: string) => void;
}

/** The errors of the open version, and what receives them. */
export interface PageReportSession {
  readonly binding: PageReportBinding | null;
  readonly errors: readonly ReportedPageError[];
}

interface OpenedPages {
  readonly errors: readonly ReportedPageError[];
  readonly versionId: string;
}

/** Collect the errors of the pages of one version, and send them to the server. */
export function usePageReport({artifactId, projectId, reports, versionId}: {
  readonly artifactId: string | null;
  readonly projectId: string;
  /** The person manages the artifact, and the version is the current one. */
  readonly reports: boolean;
  readonly versionId: string | null;
}): PageReportSession {
  const [opened, setOpened] = useState<OpenedPages | null>(null);
  const binding = useMemo(() => versionId === null ? null : {
    onError: (path: string, error: PageError) => setOpened((pages) => {
      if (pages?.versionId !== versionId) return pages;
      const errors = withError(pages.errors, reportedError(path, error));
      // A page can repeat an error without end. That must not delay the report.
      return errors === pages.errors ? pages : {errors, versionId};
    }),
    // A page that opens again starts without its earlier errors.
    onOpen: (path: string) => setOpened((pages) => ({
      errors: pages?.versionId === versionId
        ? pages.errors.filter((error) => error.path !== path)
        : [],
      versionId,
    })),
  }, [versionId]);

  const current = opened?.versionId === versionId ? opened : null;
  useEffect(() => {
    if (!reports || artifactId === null || current === null) return undefined;
    const timer = window.setTimeout(() => {
      // A failed report must not disturb the person who reads the page.
      void api.savePageReport(projectId, artifactId, current).catch(() => undefined);
    }, reportDelayMilliseconds);
    return () => window.clearTimeout(timer);
  }, [artifactId, current, projectId, reports]);

  return {binding, errors: current?.errors ?? []};
}

function reportedError(path: string, {kind, line, message, source}: PageError): ReportedPageError {
  return {
    kind,
    line,
    message: message.slice(0, maximumCharacters),
    path,
    source: source === null ? null : source.slice(0, maximumCharacters),
  };
}

/** Add an error. The result is the same list if it has this error already. */
function withError(
  errors: readonly ReportedPageError[],
  added: ReportedPageError,
): readonly ReportedPageError[] {
  const same = errors.some((error) =>
    error.path === added.path && error.source === added.source && (
      // The browser also reports a blocked file as a file that did not load.
      (added.kind === "resource" && error.kind === "blocked")
      || (error.kind === added.kind && error.line === added.line && error.message === added.message)
    )
  );
  if (same) return errors;
  const others = added.kind === "blocked"
    ? errors.filter((error) =>
      error.kind !== "resource" || error.path !== added.path || error.source !== added.source
    )
    : errors;
  return others.length >= maximumErrors ? errors : [...others, added];
}
