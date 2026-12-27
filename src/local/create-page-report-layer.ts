import {DateTime, Effect} from "effect";

import {PageReportService} from "../application/page-reports.js";
import {ArtifactRepositoryFailure} from "../core/errors.js";
import type {PageReportRepository} from "../core/page-report.js";
import type {Clock} from "../core/ports.js";

/** Concrete adapters behind page reports. */
export interface PageReportAdapters {
  readonly clock: Clock;
  readonly reports: PageReportRepository;
}

/** Build the page report service over the selected persistence adapter. */
export function createPageReportLayer(
  {clock, reports}: PageReportAdapters,
): ReturnType<typeof PageReportService.layer> {
  return PageReportService.layer({
    clock: {now: Effect.sync(() => DateTime.makeUnsafe(clock.now()))},
    storage: {
      findPageReport: (artifactId) => Effect.tryPromise({
        try: () => reports.findPageReport(artifactId),
        catch: (cause) =>
          new ArtifactRepositoryFailure({cause, operation: "findPageReport"}),
      }),
      savePageReport: (command) => Effect.tryPromise({
        try: () => reports.savePageReport(command),
        catch: (cause) =>
          new ArtifactRepositoryFailure({cause, operation: "savePageReport"}),
      }),
    },
  });
}
