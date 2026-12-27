import {csvFile, csvText} from "../lib/csv-file.ts";

/** The numbers of one artifact in the file. */
export interface StatisticsRow {
  readonly artifactId: string;
  readonly lastViewedAt: string | null;
  readonly name: string;
  readonly people: number;
  readonly projectName: string;
  readonly publicViews: number;
  readonly reuses: number;
  readonly views: number;
}

/** Write the statistics as a table that a spreadsheet opens. */
export function statisticsAsCsv(artifacts: readonly StatisticsRow[]): string {
  return csvFile([
    [
      "Artifact", "Project", "Views", "People", "Reuses", "Public link views",
      "Last opened by a member", "Artifact ID",
    ],
    ...artifacts.map((artifact) => [
      csvText(artifact.name),
      csvText(artifact.projectName),
      String(artifact.views),
      String(artifact.people),
      String(artifact.reuses),
      String(artifact.publicViews),
      artifact.lastViewedAt ?? "",
      artifact.artifactId,
    ]),
  ]);
}
