import {monitorEventLoopDelay} from "node:perf_hooks";

import {Effect, Layer, Metric, Schedule} from "effect";

const memory = Metric.gauge("artifact_server_process_memory", {
  attributes: {unit: "By"},
  description: "Resident memory of the process.",
});
const eventLoopDelay = Metric.gauge("artifact_server_event_loop_delay", {
  attributes: {unit: "s"},
  description: "Delay of the event loop in the last interval, 99th percentile.",
});

/** Read the memory and the event loop of this process at an interval. */
export function processMetricsLayer(
  intervalMilliseconds = 10_000,
): Layer.Layer<never> {
  return Layer.effectDiscard(Effect.gen(function*() {
    const delay = yield* Effect.acquireRelease(
      Effect.sync(() => {
        const histogram = monitorEventLoopDelay({resolution: 20});
        histogram.enable();
        return histogram;
      }),
      (histogram) => Effect.sync(() => {
        histogram.disable();
      }),
    );
    const observe = Effect.gen(function*() {
      yield* Metric.update(memory, process.memoryUsage.rss());
      const seconds = delay.percentile(99) / 1e9;
      yield* Metric.update(eventLoopDelay, Number.isFinite(seconds) ? seconds : 0);
      delay.reset();
    });
    yield* Effect.forkScoped(Effect.repeat(observe, Schedule.spaced(intervalMilliseconds)));
  }));
}
