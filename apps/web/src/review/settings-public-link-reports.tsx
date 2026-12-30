import {useEffect, useRef, useState} from "react";

import {api, type PageReport, type PublicLinkItem} from "@/api/client";
import {ErrorPanel} from "@/components/product";
import {Button, ButtonLink} from "@/components/ui/button";
import {type PlainMessage, t} from "@/language/language";
import {errorMessage, formatTimestamp} from "@/lib/presentation";
import {reviewHref} from "./review-routes.ts";

const reasonLabels = {
  copyright: "Copies a work without permission",
  deception: "Deceives people",
  other: "Another reason",
  personal_data: "Shows personal data",
} as const satisfies Record<PageReport["reason"], PlainMessage>;

/** Read the open reports of visitors. A standalone installation has none. */
export function usePageReports(enabled: boolean) {
  const [reports, setReports] = useState<readonly PageReport[]>([]);
  const [error, setError] = useState<Error | null>(null);
  const load = async () => {
    setError(null);
    try {
      setReports(await api.pageReports());
    } catch (caught) {
      setError(caught instanceof Error ? caught : new Error(t("The reports did not load.")));
    }
  };
  useEffect(() => { if (enabled) void load(); }, [enabled]);
  return {
    error,
    load,
    remove: (id: string) => setReports((current) => current.filter((report) => report.id !== id)),
    /** Remove the reports about pages that are not public any more. */
    removePages: (keys: ReadonlySet<string>) => setReports((current) =>
      current.filter(({artifactId, projectId}) => !keys.has(`${projectId}\0${artifactId}`))),
    reports,
  };
}

/** The current public link of a report, with what the dialog needs. */
async function reportedLink({artifactId, projectId}: PageReport): Promise<PublicLinkItem> {
  const [{artifact, current, links}, projects] = await Promise.all([
    api.artifact(projectId, artifactId),
    api.projects(),
  ]);
  const project = projects.find(({id}) => id === projectId);
  if (project === undefined) throw new Error(t("This project does not exist or you no longer have access to it."));
  return {
    artifact,
    currentVersion: current.version,
    links: {public: links.artifact},
    opensPublicly: true,
    project,
  };
}

/** What visitors reported. The admin closes the link or dismisses the report. */
export function PageReportList({disabled, error, load, onConfirm, remove, reports}:
  Omit<ReturnType<typeof usePageReports>, "removePages"> & {
    readonly disabled: boolean;
    readonly onConfirm: (items: readonly PublicLinkItem[], origin: HTMLElement) => void;
  }) {
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [dismissed, setDismissed] = useState(false);
  const title = useRef<HTMLHeadingElement>(null);
  if (error !== null) return <ErrorPanel error={error} onRetry={() => void load()} />;
  if (reports.length === 0 && !dismissed) return null;
  const run = async (work: () => Promise<void>) => {
    setPending(true);
    setFailure(null);
    try {
      await work();
    } catch (caught) {
      setFailure(caught instanceof Error ? errorMessage(caught) : t("The report did not change."));
    } finally {
      setPending(false);
    }
  };
  return (
    <section aria-labelledby="page-reports-title" className="flex flex-col gap-3">
      <h2 className="text-base font-semibold" id="page-reports-title" ref={title} tabIndex={-1}>{t("Reports")}</h2>
      <p className="as-public-links__meta">{reports.length === 0
        ? t("There are no more reports.")
        : t("Visitors reported these public pages.")}</p>
      {failure === null ? null : <p className="text-sm text-destructive" role="alert">{failure}</p>}
      <ul className="as-invitations as-page-reports empty:hidden">
        {reports.map((report) => (
          <li key={report.id}>
            <div id={`report-${report.id}`}>
              <strong><bdi>{report.artifactName}</bdi></strong>
              <p className="as-public-links__meta">
                <strong>{t(reasonLabels[report.reason])}</strong>{" · "}
                <time dateTime={report.createdAt}>{formatTimestamp(report.createdAt)}</time>
              </p>
              <p className="as-page-reports__details"><bdi>{report.details}</bdi></p>
            </div>
            <div className="as-public-links__actions">
              <ButtonLink
                aria-describedby={`report-${report.id}`}
                href={reviewHref({
                  artifactId: report.artifactId,
                  mode: null,
                  path: null,
                  projectId: report.projectId,
                  versionId: report.currentVersionId,
                  view: "focus",
                })}
                size="xs"
                variant="outline"
              >
                {t("Review##open the page to examine it")}
              </ButtonLink>
              <Button
                aria-describedby={`report-${report.id}`}
                disabled={disabled || pending}
                onClick={({currentTarget}) => void run(async () =>
                  onConfirm([await reportedLink(report)], currentTarget))}
                size="xs"
                type="button"
                variant="outline"
              >
                {t("Close link")}
              </Button>
              <Button
                aria-describedby={`report-${report.id}`}
                disabled={disabled || pending}
                onClick={() => void run(async () => {
                  await api.dismissPageReport(report.id);
                  remove(report.id);
                  setDismissed(true);
                  title.current?.focus();
                })}
                size="xs"
                type="button"
                variant="ghost"
              >
                {t("Dismiss##a report")}
              </Button>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
