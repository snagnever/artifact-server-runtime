import {Command} from "commander";
import {z} from "zod";

import {defaultProjectId} from "../../src/core/model.js";
import {loadProblems, runServiceLoad} from "./service-load.js";

const optionsSchema = z.object({
  connectTo: z.url().optional(),
  fileKib: z.coerce.number().int().min(1).max(1_024),
  maxFailureRate: z.coerce.number().min(0).max(1),
  maxP95Ms: z.coerce.number().positive(),
  minutes: z.coerce.number().positive().max(120),
  origin: z.url(),
  project: z.string().min(1),
  people: z.coerce.number().int().min(1).max(2_000),
  thinkSeconds: z.coerce.number().min(0.1).max(600),
});
const keysSchema = z.string().min(1).transform((keys) =>
  keys.split(",").map((key) => key.trim()));

const program = new Command()
  .name("load-test")
  .description("Simulate people who use a running installation. The keys come from ARTIFACT_SERVER_LOAD_TEST_API_KEYS, with a comma between two keys.")
  .requiredOption("--origin <url>", "application origin of the installation")
  .option("--project <id>", "project for the pages of the test", defaultProjectId)
  .option("--people <number>", "people at the same time", "50")
  .option("--minutes <number>", "duration of the measurement", "5")
  .option("--think-seconds <number>", "mean time between two actions of one person", "5")
  .option("--file-kib <number>", "size of each published page", "64")
  .option("--connect-to <url>", "send each request to this origin, such as http://127.0.0.1:8787")
  .option("--max-p95-ms <number>", "greatest p95 of each action", "1000")
  .option("--max-failure-rate <number>", "greatest part of the actions that can fail", "0.01");

async function main(): Promise<void> {
  // pnpm gives its separator to the script.
  program.parse(process.argv.filter((argument) => argument !== "--"));
  const options = optionsSchema.parse(program.opts());
  const report = await runServiceLoad({
    apiKeys: keysSchema.parse(process.env["ARTIFACT_SERVER_LOAD_TEST_API_KEYS"]),
    connectTo: options.connectTo ?? null,
    durationSeconds: options.minutes * 60,
    fileBytes: options.fileKib * 1_024,
    origin: options.origin,
    people: options.people,
    projectId: options.project,
    thinkSeconds: options.thinkSeconds,
  });
  const problems = loadProblems(report, {
    failureRate: options.maxFailureRate,
    p95Milliseconds: options.maxP95Ms,
  });
  process.stdout.write(`${JSON.stringify({...report, problems}, null, 2)}\n`);
  if (problems.length > 0) process.exitCode = 1;
}

void main().catch((cause: unknown) => {
  process.stderr.write(`${cause instanceof Error ? cause.message : "The load test failed."}\n`);
  process.exitCode = 1;
});
