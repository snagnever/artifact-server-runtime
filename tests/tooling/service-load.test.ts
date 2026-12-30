import {afterEach, expect, test} from "vitest";

import {loadProblems, runServiceLoad, type ServiceLoadReport} from
  "../../project/performance/service-load.js";
import {defaultProjectId} from "../../src/core/model.js";
import {
  createTestInstallation,
  removeTestInstallation,
  startTestServer,
} from "../support/runtime-harness.js";

const closers: (() => Promise<void>)[] = [];
const limits = {failureRate: 0.01, p95Milliseconds: 10_000};

afterEach(async () => {
  for (const close of closers.splice(0).toReversed()) {
    // The server closes before its files leave.
    // eslint-disable-next-line no-await-in-loop
    await close();
  }
});

async function startInstallation() {
  const installation = await createTestInstallation();
  closers.push(() => removeTestInstallation(installation));
  const server = await startTestServer(installation);
  closers.push(() => server.stop());
  return {apiToken: installation.apiToken, baseUrl: server.baseUrl};
}

const load = (baseUrl: string, apiKey: string): Promise<ServiceLoadReport> =>
  runServiceLoad({
    apiKeys: [apiKey],
    connectTo: baseUrl,
    durationSeconds: 3,
    fileBytes: 1_024,
    origin: baseUrl,
    people: 10,
    projectId: defaultProjectId,
    thinkSeconds: 0.05,
  });

test("a load test does each action, finds no failure, and leaves no page", async () => {
  const {apiToken, baseUrl} = await startInstallation();
  const report = await load(baseUrl, apiToken);
  expect(report.failures).toEqual({});
  expect(loadProblems(report, limits)).toEqual([]);
  const list = await fetch(`${baseUrl}/api/v1/artifacts`, {
    headers: {Authorization: `Bearer ${apiToken}`},
  });
  await expect(list.json()).resolves.toMatchObject({artifacts: []});
});

test("a load test reports each failure and each slow action", async () => {
  const {baseUrl} = await startInstallation();
  await expect(load(baseUrl, "no-key")).rejects.toThrow("HTTP 401");
  const operation = {
    count: 90,
    failures: 0,
    maximumMilliseconds: 900,
    p50Milliseconds: 10,
    p95Milliseconds: 20,
    p99Milliseconds: 800,
  };
  const problems = loadProblems({
    durationSeconds: 60,
    failures: {"list: HTTP 503": 10},
    operations: {
      list: {...operation, failures: 10},
      "open page": {...operation, p95Milliseconds: 10_001},
      publish: {...operation, count: 0},
      "read comments": operation,
    },
    people: 10,
    requestsPerSecond: 5,
  }, limits);
  expect(problems).toEqual([
    "list: 10 of 100 failed.",
    "open page: p95 is 10001 ms, and the limit is 10000 ms.",
    "publish: the test did not do it. Use more people or more time.",
  ]);
});
