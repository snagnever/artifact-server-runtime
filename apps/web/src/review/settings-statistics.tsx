import {useCallback, useEffect, useState} from "react";

import {api, type InstallationStatistics, type ListedStatistics} from "@/api/client";
import {ErrorPanel, PageHeader, StatePanel} from "@/components/product";
import {Button} from "@/components/ui/button";
import {Checkbox} from "@/components/ui/checkbox";
import {Label} from "@/components/ui/label";
import {formatNumber, t} from "@/language/language";
import {errorMessage, formatTimestamp} from "@/lib/presentation";
import {saveFile} from "@/page-runtime/downloads";
import {projectName} from "./project-name.ts";
import {reviewHref} from "./review-routes.ts";
import {statisticsAsCsv} from "./statistics-csv.ts";

const rowsPerStep = 50;

const projectOf = ({projectId, projectName: name}: ListedStatistics): string =>
  projectName({id: projectId, name});

/** How often people use each artifact, for an administrator. It names no person. */
export function StatisticsScreen() {
  const [loaded, setLoaded] = useState<InstallationStatistics | null>(null);
  const [error, setError] = useState<Error | null>(null);
  const [saveError, setSaveError] = useState<Error | null>(null);
  const [pending, setPending] = useState(false);
  const [shownRows, setShownRows] = useState(rowsPerStep);

  const load = useCallback(async (): Promise<void> => {
    setError(null);
    try {
      setLoaded(await api.installationStatistics());
    } catch (caught) {
      setError(caught instanceof Error ? caught : new Error(t("The statistics could not be loaded.")));
    }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const setViewerActivity = async (viewerActivity: boolean): Promise<void> => {
    if (pending || loaded === null) return;
    setPending(true);
    setSaveError(null);
    try {
      const saved = await api.setViewerActivity(viewerActivity);
      setLoaded({...loaded, ...saved});
    } catch (caught) {
      setSaveError(caught instanceof Error ? caught : new Error(t("The setting could not be saved.")));
    } finally {
      setPending(false);
    }
  };

  const artifacts = loaded?.artifacts ?? [];
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        actions={artifacts.length === 0 ? undefined : (
          <Button
            onClick={() => saveFile({
              content: new Blob([statisticsAsCsv(
                artifacts.map((artifact) => ({...artifact, projectName: projectOf(artifact)})),
              )]),
              name: "artifact-statistics.csv",
            })}
            type="button"
            variant="outline"
          >
            {t("Download CSV")}
          </Button>
        )}
        description={t("How often people open each artifact. The owner’s own visits do not count.")}
        title={t("Statistics")}
      />
      {error === null ? null : <ErrorPanel error={error} onRetry={() => void load()} />}
      {error === null && loaded === null ? <p role="status">{t("Loading statistics…")}</p> : null}
      {loaded === null ? null : (
        <>
          <div className="as-viewer-activity">
            <Checkbox
              aria-describedby="viewer-activity-help"
              checked={loaded.viewerActivity}
              disabled={pending}
              id="viewer-activity"
              onCheckedChange={(checked) => void setViewerActivity(checked)}
            />
            <div>
              <Label className="text-sm normal-case tracking-normal" htmlFor="viewer-activity">
                {t("Owners see who opened their artifacts")}
              </Label>
              <p id="viewer-activity-help">
                {t("When this is off, owners see only the numbers. The numbers continue to count.")}
              </p>
              {saveError === null ? null : <p role="alert">{errorMessage(saveError)}</p>}
            </div>
          </div>
          {artifacts.length === 0 ? (
            <StatePanel
              description={t("An artifact appears here after another person opens it.")}
              title={t("No views yet")}
            />
          ) : (
            <>
              <StatisticsTable artifacts={artifacts.slice(0, shownRows)} />
              {artifacts.length <= shownRows ? null : (
                <Button
                  className="self-start"
                  onClick={() => setShownRows(shownRows + rowsPerStep)}
                  type="button"
                  variant="outline"
                >
                  {t("Show more ({count})", {count: formatNumber(artifacts.length - shownRows)})}
                </Button>
              )}
              {loaded.incomplete ? (
                <p className="text-sm text-muted-foreground">
                  {t("The list has the {count} artifacts with the most views.", {count: formatNumber(artifacts.length)})}
                </p>
              ) : null}
            </>
          )}
        </>
      )}
    </div>
  );
}

function StatisticsTable({artifacts}: {readonly artifacts: readonly ListedStatistics[]}) {
  return (
    <div className="as-settings-table as-statistics-table">
      <table className="w-full text-left text-sm">
        <thead>
          <tr>
            <th>{t("Artifact")}</th>
            <th>{t("Views")}</th>
            <th>{t("People")}</th>
            <th>{t("Reuses")}</th>
            <th>{t("Public link views")}</th>
            <th>{t("Last opened")}</th>
          </tr>
        </thead>
        <tbody>
          {artifacts.map((artifact) => (
            <tr className="border-b last:border-b-0" key={artifact.artifactId}>
              <td>
                <a
                  href={reviewHref({
                    artifactId: artifact.artifactId,
                    mode: null,
                    path: null,
                    projectId: artifact.projectId,
                    versionId: null,
                    view: null,
                  })}
                >
                  <strong><bdi>{artifact.name}</bdi></strong>
                </a>
                <div className="text-muted-foreground"><bdi>{projectOf(artifact)}</bdi></div>
              </td>
              <NumberCell label={t("Views")} value={artifact.views} />
              <NumberCell label={t("People")} value={artifact.people} />
              <NumberCell label={t("Reuses")} value={artifact.reuses} />
              <NumberCell label={t("Public link views")} value={artifact.publicViews} />
              <td className="text-muted-foreground">
                <span className="as-settings-table__label">{t("Last opened")}{" "}</span>
                {artifact.lastViewedAt === null ? t("Not by a member") : (
                  <time dateTime={artifact.lastViewedAt}>{formatTimestamp(artifact.lastViewedAt)}</time>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function NumberCell({label, value}: {readonly label: string; readonly value: number}) {
  return (
    <td>
      <span className="as-settings-table__label">{label} </span>
      {formatNumber(value)}
    </td>
  );
}
