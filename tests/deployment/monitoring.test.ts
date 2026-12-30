import {readFile} from "node:fs/promises";
import path from "node:path";

import {Effect, Metric} from "effect";
import {expect, test} from "vitest";

import {observeHttpRequest} from
  "../../src/observability/application-observability.js";
import {
  announceBackgroundWork,
  observeBackgroundWork,
  observeLastSuccess,
} from "../../src/observability/background-work-metrics.js";
import {processMetricsLayer} from "../../src/observability/process-metrics.js";

const repositoryRoot = path.resolve(import.meta.dirname, "../..");
/** How Prometheus writes the unit of a metric at the end of its name. */
const units = new Map([["By", "bytes"], ["milliseconds", "milliseconds"], ["s", "seconds"]]);

/** Record each metric one time, and give the names that Prometheus shows. */
const exportedNames = Effect.gen(function*() {
  yield* observeHttpRequest({
    completedRequestLogSampleRate: 0,
    durationMilliseconds: 1,
    method: "GET",
    protocol: "http",
    requestId: "00000000",
    route: "/health",
    status: 200,
  });
  yield* announceBackgroundWork("backup");
  yield* observeLastSuccess("backup", new Date());
  yield* Effect.sleep(20);
  const snapshot = yield* Metric.snapshot;
  return new Set(snapshot.flatMap(({attributes, id, type}) => {
    const unit = units.get(attributes?.["unit"] ?? attributes?.["time_unit"] ?? "");
    const name = unit === undefined ? id : `${id}_${unit}`;
    return type === "Histogram" ? [`${name}_bucket`, `${name}_count`, `${name}_sum`] : [name];
  }));
}).pipe(
  Effect.provide(processMetricsLayer()),
  Effect.provideService(Metric.MetricRegistry, new Map()),
);

test("OPS-017-B: each alert rule uses a metric that the server exports, and the guide explains it", async () => {
  const [alerts, guide] = await Promise.all([
    readFile(path.join(repositoryRoot, "packaging/monitoring/alerts.yaml"), "utf8"),
    readFile(path.join(repositoryRoot, "docs/operations.md"), "utf8"),
  ]);
  const used = new Set(alerts.match(/artifact_server_[a-z_]+/gu));
  const exported = await Effect.runPromise(exportedNames);
  expect(used.size).toBeGreaterThan(4);
  expect([...used].filter((name) => !exported.has(name))).toEqual([]);

  const names = [...alerts.matchAll(/alert: (\w+)/gu)].map(([, name]) => name);
  expect(names.length).toBeGreaterThan(5);
  expect(names.filter((name) => !guide.includes(`\`${name}\``))).toEqual([]);
});

test("OPS-017-F: a failed pass changes the counter and not the time of the last success", async () => {
  const snapshot = await Effect.runPromise(Effect.gen(function*() {
    yield* announceBackgroundWork("cleanup");
    yield* observeBackgroundWork("cleanup", "succeeded", new Date(5_000));
    yield* observeBackgroundWork("cleanup", "failed", new Date(9_000));
    return yield* Metric.snapshot;
  }).pipe(Effect.provideService(Metric.MetricRegistry, new Map())));
  expect(snapshot).toMatchObject([
    {attributes: {outcome: "failed", work: "cleanup"}, state: {count: 1}},
    {attributes: {outcome: "succeeded", work: "cleanup"}, state: {count: 1}},
    {attributes: {work: "cleanup"}, state: {value: 5}},
  ]);
});
