/**
 * One server process that writes documents for the concurrency test. It reads
 * its task from the first line of standard input, reports `ready`, and writes
 * after the second line, so that several processes write at the same time.
 */
import {createInterface} from "node:readline";

import {z} from "zod";

import type {ArtifactRecord} from "../../src/core/model.js";
import {ArtifactDataFixture, browserPerson} from "./artifact-data.js";
import {attachPostgresDocumentStorage} from "./postgres-document-storage.js";

const taskSchema = z.object({
  artifact: z.custom<ArtifactRecord>(),
  databaseUrl: z.string(),
  limits: z.object({artifactBytes: z.number(), artifactDocuments: z.number()}),
  person: z.string(),
  writes: z.array(z.object({
    expectedRevision: z.number().nullable(),
    id: z.string(),
    value: z.record(z.string(), z.string()),
  })),
});

const lines = createInterface({input: process.stdin})[Symbol.asyncIterator]();
const nextLine = async () => z.string().parse((await lines.next()).value);

const task = taskSchema.parse(JSON.parse(await nextLine()));
const fixture = await ArtifactDataFixture.attach(
  task.artifact,
  attachPostgresDocumentStorage(task.databaseUrl),
  task.limits,
);
const person = browserPerson(task.person);
await fixture.usage(person);
process.stdout.write("ready\n");
await nextLine();
const results = await Promise.all(task.writes.map(({expectedRevision, id, value}) =>
  fixture.set(person, "board", id, value, {expectedRevision})
));
process.stdout.write(`${JSON.stringify(results)}\n`);
await fixture.close();
process.exit(0);
