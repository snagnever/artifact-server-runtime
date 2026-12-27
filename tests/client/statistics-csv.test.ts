import {expect, test} from "vitest";

import {statisticsAsCsv} from "../../apps/web/src/review/statistics-csv.js";

const numbers = {
  lastViewedAt: null,
  people: 2,
  projectId: "prj_one",
  publicViews: 40,
  reuses: 1,
  views: 1_200,
};

test("the statistics file keeps the numbers, quotes a separator, and stops a name that is a formula", () => {
  const csv = statisticsAsCsv([
    {...numbers, artifactId: "art_1", name: 'Costs, "2026"', projectName: "Field"},
    {
      ...numbers,
      artifactId: "art_2",
      lastViewedAt: "2026-12-27T12:00:00.000Z",
      name: "=HYPERLINK(1)",
      projectName: "Field",
    },
  ]);
  expect(csv).toBe([
    "\uFEFFArtifact,Project,Views,People,Reuses,Public link views,Last opened by a member,Artifact ID",
    '"Costs, ""2026""",Field,1200,2,1,40,,art_1',
    "'=HYPERLINK(1),Field,1200,2,1,40,2026-12-27T12:00:00.000Z,art_2",
    "",
  ].join("\r\n"));
});
