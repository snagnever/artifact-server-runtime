import {createHash, randomUUID} from "node:crypto";
import {Agent as HttpAgent, request as httpRequest} from "node:http";
import {Agent as HttpsAgent, request as httpsRequest} from "node:https";
import {performance} from "node:perf_hooks";
import {setTimeout as wait} from "node:timers/promises";

import {z} from "zod";

/** What the load test does against one running installation. */
export interface ServiceLoadConfig {
  /** One person uses each key in turn. A key can have a request limit. */
  readonly apiKeys: readonly string[];
  /** Send each request to this origin, with the public address as its Host. */
  readonly connectTo: string | null;
  readonly durationSeconds: number;
  readonly fileBytes: number;
  readonly origin: string;
  readonly people: number;
  /** The test writes only into this project. */
  readonly projectId: string;
  /** The mean time between two actions of one person. */
  readonly thinkSeconds: number;
}

export interface OperationReport {
  readonly count: number;
  readonly failures: number;
  readonly maximumMilliseconds: number;
  readonly p50Milliseconds: number;
  readonly p95Milliseconds: number;
  readonly p99Milliseconds: number;
}

export interface ServiceLoadReport {
  readonly durationSeconds: number;
  /** The number of failures for each reason, such as `list: HTTP 503`. */
  readonly failures: Readonly<Record<string, number>>;
  readonly operations: Readonly<Record<string, OperationReport>>;
  readonly people: number;
  readonly requestsPerSecond: number;
}

const requestTimeoutMilliseconds = 30_000;
const preparedPages = 20;
const uploadSchema = z.object({
  commitUrl: z.url(),
  files: z.array(z.object({uploadUrl: z.url()})).length(1),
});
const publicationSchema = z.object({
  artifact: z.object({currentVersionId: z.string(), id: z.string()}),
});
const leaseSchema = z.object({baseUrl: z.url()});
type Page = z.infer<typeof publicationSchema>["artifact"];

/** What each person does. The weight says how frequent an action is. */
const actions = [
  {name: "list", weight: 35},
  {name: "open page", weight: 40},
  {name: "read comments", weight: 15},
  {name: "write comment", weight: 6},
  {name: "publish", weight: 4},
] as const;
type Action = (typeof actions)[number]["name"];

interface Answer {
  readonly body: string;
  readonly status: number;
}

class LoadFailure extends Error {}

/**
 * Simulate people who use one installation at the same time. The test writes
 * only into one project, and it deletes its pages at the end.
 */
export async function runServiceLoad(
  config: ServiceLoadConfig,
): Promise<ServiceLoadReport> {
  const client = new LoadClient(config);
  const firstKey = config.apiKeys[0];
  if (firstKey === undefined) throw new Error("The load test needs an API key.");
  const pages: Page[] = [];
  try {
    for (let index = 0; index < preparedPages; index += 1) {
      // The pages exist before the measurement, so their order has no effect.
      // eslint-disable-next-line no-await-in-loop
      pages.push(await client.publish(firstKey, config.projectId));
    }
    const samples = new Map<Action, number[]>(actions.map(({name}) => [name, []]));
    const failures = new Map<string, number>();
    const requestsBefore = client.requests;
    const started = performance.now();
    const end = started + config.durationSeconds * 1_000;
    await Promise.all(Array.from({length: config.people}, async (_, person) => {
      const apiKey = config.apiKeys[person % config.apiKeys.length] ?? firstKey;
      // The people do not start in the same moment.
      await wait(Math.random() * config.thinkSeconds * 1_000);
      while (performance.now() < end) {
        const action = chooseAction();
        const startedAt = performance.now();
        try {
          // One person does one action after the other.
          // eslint-disable-next-line no-await-in-loop
          await client.act(action, apiKey, config.projectId, pages);
          samples.get(action)?.push(performance.now() - startedAt);
        } catch (cause) {
          const reason = `${action}: ${cause instanceof Error ? cause.message : "unknown"}`;
          failures.set(reason, (failures.get(reason) ?? 0) + 1);
        }
        // eslint-disable-next-line no-await-in-loop
        await wait(config.thinkSeconds * 1_000 * (0.5 + Math.random()));
      }
    }));
    const seconds = (performance.now() - started) / 1_000;
    return {
      durationSeconds: round(seconds),
      failures: Object.fromEntries(failures),
      operations: Object.fromEntries(actions.map(({name}) => [
        name,
        summarize(samples.get(name) ?? [], [...failures]
          .filter(([reason]) => reason.startsWith(`${name}: `))
          .reduce((sum, [, count]) => sum + count, 0)),
      ])),
      people: config.people,
      requestsPerSecond: round((client.requests - requestsBefore) / seconds),
    };
  } finally {
    for (const page of pages) {
      // eslint-disable-next-line no-await-in-loop
      await client.json(firstKey, "DELETE", `/api/v1/artifacts/${page.id}?projectId=${config.projectId}`, {
        expectedCurrentVersionId: page.currentVersionId,
      });
    }
    client.close();
  }
}

/** Tell why a report is not good enough, or give nothing. */
export function loadProblems(
  report: ServiceLoadReport,
  limits: {readonly failureRate: number; readonly p95Milliseconds: number},
): readonly string[] {
  return Object.entries(report.operations).flatMap(([name, operation]) => {
    const attempts = operation.count + operation.failures;
    if (attempts === 0) return [`${name}: the test did not do it. Use more people or more time.`];
    const problems: string[] = [];
    if (operation.failures / attempts > limits.failureRate) {
      problems.push(`${name}: ${operation.failures} of ${attempts} failed.`);
    }
    if (operation.p95Milliseconds > limits.p95Milliseconds) {
      problems.push(
        `${name}: p95 is ${operation.p95Milliseconds} ms, and the limit is ${limits.p95Milliseconds} ms.`,
      );
    }
    return problems;
  });
}

class LoadClient {
  requests = 0;
  readonly #agents = {
    http: new HttpAgent({keepAlive: true}),
    https: new HttpsAgent({keepAlive: true}),
  };
  readonly #config: ServiceLoadConfig;

  constructor(config: ServiceLoadConfig) {
    this.#config = config;
  }

  close(): void {
    this.#agents.http.destroy();
    this.#agents.https.destroy();
  }

  async act(
    action: Action,
    apiKey: string,
    projectId: string,
    pages: Page[],
  ): Promise<void> {
    const page = pages[Math.floor(Math.random() * pages.length)];
    if (page === undefined) throw new Error("The load test has no page.");
    const artifact = `/api/v1/artifacts/${page.id}`;
    const project = `projectId=${projectId}`;
    switch (action) {
      case "list":
        await this.json(apiKey, "GET", `/api/v1/artifacts?limit=50&${project}`);
        return;
      case "open page": {
        await this.json(apiKey, "GET", `${artifact}?${project}`);
        const {baseUrl} = leaseSchema.parse(await this.json(
          apiKey,
          "POST",
          `${artifact}/versions/${page.currentVersionId}/preview-leases?${project}`,
        ));
        await this.#send("GET", new URL("index.html", baseUrl), {});
        return;
      }
      case "read comments":
        await this.json(apiKey, "GET", `${artifact}/comments?${project}`);
        return;
      case "write comment":
        await this.json(
          apiKey,
          "POST",
          `${artifact}/versions/${page.currentVersionId}/comments?${project}`,
          {body: "A comment of the load test."},
        );
        return;
      case "publish":
        pages.push(await this.publish(apiKey, projectId));
    }
  }

  async publish(apiKey: string, projectId: string): Promise<Page> {
    const title = randomUUID();
    const bytes = Buffer.from(
      `<!doctype html><title>${title}</title><p>${"load ".repeat(this.#config.fileBytes / 5)}</p>`,
    );
    const upload = uploadSchema.parse(await this.json(apiKey, "POST", "/api/v1/uploads", {
      entryPath: "index.html",
      files: [{
        mediaType: "text/html; charset=utf-8",
        path: "index.html",
        sha256: createHash("sha256").update(bytes).digest("hex"),
        size: bytes.byteLength,
      }],
      projectId,
    }));
    await this.#send("PUT", new URL(upload.files[0]?.uploadUrl ?? ""), {
      Authorization: `Bearer ${apiKey}`,
    }, bytes);
    return publicationSchema.parse(await this.json(apiKey, "POST", upload.commitUrl, {
      target: {
        accessSetting: "account_required",
        kind: "new_artifact",
        name: `Load test ${title}`,
        tags: ["load-test"],
      },
    })).artifact;
  }

  async json(
    apiKey: string,
    method: string,
    path: string,
    body?: z.core.util.JSONType,
  ): Promise<z.core.util.JSONType> {
    const answer = await this.#send(
      method,
      new URL(path, this.#config.origin),
      {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
        "Idempotency-Key": randomUUID(),
      },
      body === undefined ? undefined : Buffer.from(JSON.stringify(body)),
    );
    return z.json().parse(JSON.parse(answer.body));
  }

  #send(
    method: string,
    url: URL,
    headers: Readonly<Record<string, string>>,
    body?: Buffer,
  ): Promise<Answer> {
    this.requests += 1;
    const target = this.#config.connectTo === null ? url : new URL(this.#config.connectTo);
    const secure = target.protocol === "https:";
    return new Promise((resolve, reject) => {
      const outgoing = (secure ? httpsRequest : httpRequest)({
        agent: secure ? this.#agents.https : this.#agents.http,
        headers: {...headers, Host: url.host, "Content-Length": body?.byteLength ?? 0},
        hostname: target.hostname,
        method,
        path: `${url.pathname}${url.search}`,
        port: target.port,
        servername: url.hostname,
      }, (incoming) => {
        const chunks: Buffer[] = [];
        incoming.on("data", (chunk: Buffer) => chunks.push(chunk));
        incoming.on("error", reject);
        incoming.on("end", () => {
          const status = incoming.statusCode ?? 0;
          if (status >= 200 && status < 300) {
            resolve({body: Buffer.concat(chunks).toString("utf8"), status});
          } else {
            reject(new LoadFailure(`HTTP ${status}`));
          }
        });
      });
      outgoing.setTimeout(requestTimeoutMilliseconds, () => {
        outgoing.destroy(new LoadFailure("no answer in 30 seconds"));
      });
      outgoing.on("error", reject);
      outgoing.end(body);
    });
  }
}

function chooseAction(): Action {
  let rest = Math.random() * actions.reduce((sum, {weight}) => sum + weight, 0);
  for (const {name, weight} of actions) {
    rest -= weight;
    if (rest < 0) return name;
  }
  return "list";
}

function summarize(samples: readonly number[], failures: number): OperationReport {
  const sorted = samples.toSorted((left, right) => left - right);
  const at = (part: number) =>
    round(sorted[Math.max(0, Math.ceil(sorted.length * part) - 1)] ?? 0);
  return {
    count: sorted.length,
    failures,
    maximumMilliseconds: at(1),
    p50Milliseconds: at(0.5),
    p95Milliseconds: at(0.95),
    p99Milliseconds: at(0.99),
  };
}

const round = (value: number) => Math.round(value * 10) / 10;
