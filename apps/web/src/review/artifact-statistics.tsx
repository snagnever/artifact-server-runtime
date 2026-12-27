import {useEffect, useState} from "react";

import {api, type VisibleStatistics} from "@/api/client";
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
      <InspectorSection title="Statistics">
        <p className="as-inspector-error" role="alert">The statistics could not be loaded.</p>
      </InspectorSection>
    );
  }
  const {statistics, viewerActivity, viewers} = read;
  if (statistics === null) {
    return viewerActivity ? (
      <InspectorSection title="Statistics">
        <p className="as-inspector-empty">The owner can see that you opened this artifact.</p>
      </InspectorSection>
    ) : null;
  }
  return (
    <InspectorSection title="Statistics">
      <InspectorRow label="Views" value={statistics.views.toLocaleString()} />
      <InspectorRow label="People" value={statistics.people.toLocaleString()} />
      <InspectorRow label="Reuses" value={statistics.reuses.toLocaleString()} />
      <InspectorRow label="Public link views" value={statistics.publicViews.toLocaleString()} />
      {viewers === null || viewers.length === 0 ? null : (
        <>
          <h3 className="as-viewers__title" id="as-viewers-title">Opened by</h3>
          <ul aria-labelledby="as-viewers-title" className="as-viewers">
            {viewers.map(({lastViewedAt, name}, index) => (
              <li key={`${index}-${lastViewedAt}`}>
                <span><bdi>{name ?? "Former member"}</bdi></span>
                <time dateTime={lastViewedAt}>{formatTimestamp(lastViewedAt)}</time>
              </li>
            ))}
          </ul>
          {statistics.people > viewers.length ? (
            <p className="as-inspector-empty">
              The list has the last {viewers.length} of {statistics.people} people.
            </p>
          ) : null}
        </>
      )}
      <p className="as-inspector-empty">
        The owner’s own visits do not count. The public link counts visits, not people.
      </p>
    </InspectorSection>
  );
}
