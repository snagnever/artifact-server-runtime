import {useEffect, useState} from "react";

import {api, type VisibleStatistics} from "@/api/client";
import {formatNumber, t} from "@/language/language";
import {formatTimestamp} from "@/lib/presentation";
import {InspectorRow, InspectorSection} from "./inspector-section.tsx";

/**
 * How often other people opened one artifact, for the person who manages it.
 * Each other person reads that the owner can see the opening.
 */
export function StatisticsSection({artifactId, projectId}: {
  readonly artifactId: string;
  readonly projectId: string;
}) {
  const [read, setRead] = useState<VisibleStatistics | "failed" | null>(null);
  useEffect(() => {
    let current = true;
    const load = async (): Promise<void> => {
      const found = await api.statistics(projectId, artifactId).catch(() => "failed" as const);
      if (current) setRead(found);
    };
    void load();
    return () => { current = false; };
  }, [artifactId, projectId]);

  if (read === null) return null;
  if (read === "failed") {
    return (
      <InspectorSection title={t("Statistics")}>
        <p className="as-inspector-error" role="alert">{t("The statistics could not be loaded.")}</p>
      </InspectorSection>
    );
  }
  const {statistics, viewerActivity, viewers} = read;
  if (statistics === null) {
    return viewerActivity ? (
      <InspectorSection title={t("Statistics")}>
        <p className="as-inspector-empty">{t("The owner can see that you opened this artifact.")}</p>
      </InspectorSection>
    ) : null;
  }
  return (
    <InspectorSection title={t("Statistics")}>
      <InspectorRow label={t("Views")} value={formatNumber(statistics.views)} />
      <InspectorRow label={t("People")} value={formatNumber(statistics.people)} />
      <InspectorRow label={t("Reuses")} value={formatNumber(statistics.reuses)} />
      <InspectorRow label={t("Public link views")} value={formatNumber(statistics.publicViews)} />
      {viewers === null || viewers.length === 0 ? null : (
        <>
          <h3 className="as-viewers__title" id="as-viewers-title">{t("Opened by")}</h3>
          <ul aria-labelledby="as-viewers-title" className="as-viewers">
            {viewers.map(({lastViewedAt, name}, index) => (
              <li key={`${index}-${lastViewedAt}`}>
                <span><bdi>{name ?? t("Former member")}</bdi></span>
                <time dateTime={lastViewedAt}>{formatTimestamp(lastViewedAt)}</time>
              </li>
            ))}
          </ul>
          {statistics.people > viewers.length ? (
            <p className="as-inspector-empty">
              {t("The list has the last {shown} of {total} people.", {
                shown: formatNumber(viewers.length),
                total: formatNumber(statistics.people),
              })}
            </p>
          ) : null}
        </>
      )}
      <p className="as-inspector-empty">
        {t("The owner’s own visits do not count. The public link counts visits, not people.")}
      </p>
    </InspectorSection>
  );
}
