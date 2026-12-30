import {Effect, Metric} from "effect";

/** Work that no person waits for, so only a metric shows that it stopped. */
export type BackgroundWork = "backup" | "cleanup";

// A collector for Prometheus puts the unit at the end of the name.
const backgroundWork = Metric.counter("artifact_server_background_work_total", {
  description: "Passes of the background work.",
  incremental: true,
});
const lastSuccess = Metric.gauge("artifact_server_background_work_last_success", {
  attributes: {unit: "s"},
  description: "Unix time of the last complete pass of the background work.",
});
/** Start the counters at zero, so an alert also sees the first failure. */
export const announceBackgroundWork = (work: BackgroundWork): Effect.Effect<void> =>
  Effect.forEach(["failed", "succeeded"], (outcome) =>
    Metric.update(Metric.withAttributes(backgroundWork, {outcome, work}), 0), {discard: true});

/** Record the end of one pass of the background work. */
export const observeBackgroundWork = Effect.fn("observeBackgroundWork")(function*(
  work: BackgroundWork,
  outcome: "failed" | "succeeded",
  at: Date = new Date(),
) {
  yield* Metric.update(Metric.withAttributes(backgroundWork, {outcome, work}), 1);
  if (outcome === "succeeded") yield* observeLastSuccess(work, at);
});

/** Record an earlier pass, so a new process knows it too. */
export const observeLastSuccess = (work: BackgroundWork, at: Date): Effect.Effect<void> =>
  Metric.update(Metric.withAttributes(lastSuccess, {work}), at.getTime() / 1_000);
