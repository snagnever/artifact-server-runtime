import {spawn} from "node:child_process";
import {mkdtemp, rm, writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import path from "node:path";

import {afterAll, beforeAll, describe, expect, test} from "vitest";
import {z} from "zod";

import {defaultDocumentLimits} from "../../src/core/artifact-data.js";
import {
  type KeyActor,
  type RequestBody,
  RestrictedAccessClient,
  type TestArtifact,
} from "../support/restricted-access.js";
import {
  createTestInstallation,
  removeTestInstallation,
  type RunningTestServer,
  startTestServer,
  type TestInstallation,
} from "../support/runtime-harness.js";

const repositoryRoot = path.resolve(import.meta.dirname, "../..");
const declaration = {
  data: {
    collections: {
      board: {read: "member", write: "member"},
      config: {read: "manager", write: "manager"},
      inbox: {read: "manager", write: "member"},
    },
    personal: true,
  },
  version: 1,
};
const maximumDocuments = 130;
const batchSchema = z.object({
  appliedAt: z.string(),
  replayed: z.boolean(),
  results: z.array(z.object({
    existed: z.boolean(),
    id: z.string(),
    revision: z.number().nullable(),
  }).loose()),
}).strict();
const failureSchema = z.object({
  error: z.object({code: z.string(), index: z.number().optional()}).loose(),
});
const usageSchema = z.object({
  usage: z.object({documentBytes: z.number(), documentCount: z.number()}).loose(),
}).loose();
const importSchema = z.object({
  batches: z.array(z.object({documents: z.number()})),
  ignoredFiles: z.array(z.string()),
  remainingDocuments: z.number(),
  writtenDocuments: z.number(),
}).loose();

const target = (documentId: string, change: RequestBody) => ({
  collection: "board",
  documentId,
  expectedRevision: 0,
  scope: "shared",
  ...change,
});

const write = (documentId: string, change: RequestBody = {}) =>
  target(documentId, {op: "set", value: {title: documentId}, ...change});

describe("batches of artifact documents", () => {
  let installation: TestInstallation;
  let server: RunningTestServer;
  let client: RestrictedAccessClient;
  let owner: KeyActor;
  let member: KeyActor;
  let artifact: TestArtifact;
  let directory: string;

  beforeAll(async () => {
    directory = await mkdtemp(path.join(tmpdir(), "artifact-server-import-"));
    installation = await createTestInstallation();
    server = await startTestServer(installation, {
      documentLimits: {
        ...defaultDocumentLimits,
        artifactDocuments: maximumDocuments,
      },
    });
    client = await RestrictedAccessClient.start(server, installation);
    owner = await client.member("Ada", "ada@example.test");
    member = await client.member("Ben", "ben@example.test");
    ({artifact} =
      await client.publish(owner, installation, "Board", "account_required"));
    const declared = await client.mcp(owner, "artifact_set_runtime", {
      artifactId: artifact.id,
      declaration,
      expectedCurrentVersionId: artifact.currentVersionId,
      idempotencyKey: "declare-for-batch-0001",
    });
    if (declared.isError) throw new Error("The declaration was refused.");
  });

  afterAll(async () => {
    await server.stop();
    await removeTestInstallation(installation);
    await rm(directory, {force: true, recursive: true});
  });

  const batch = (actor: KeyActor, idempotencyKey: string, writes: readonly RequestBody[]) =>
    client.mcp(actor, "data_batch", {artifactId: artifact.id, idempotencyKey, writes});

  const usage = async () =>
    usageSchema.parse(
      await (await client.api(
        owner,
        "GET",
        `/api/v1/artifacts/${artifact.id}/runtime`,
      )).json(),
    ).usage;

  const read = async (collection: string, documentId: string) =>
    (await client.mcp(owner, "data_get", {
      artifactId: artifact.id,
      collection,
      documentId,
      scope: "shared",
    })).structured;

  const importDirectory = (actor: KeyActor, ...options: readonly string[]) =>
    runCli(
      [
        "data",
        "import",
        directory,
        "--artifact",
        artifact.id,
        "--collection",
        "board",
        "--server",
        server.baseUrl,
        ...options,
      ],
      actor.token,
    );

  test("RTM-009-B: an agent changes several collections with one batch and gets the original result after a lost response, and the CLI imports a directory", async () => {
    await batch(owner, "agent-batch-key-0001", [
      write("plan", {value: {body: "Paint the wall, then paint the door.", n: 1}}),
      write("old"),
    ]);
    const writes = [
      write("theme", {collection: "config", value: {dark: true}}),
      target("plan", {
        expectedRevision: 1,
        field: ["body"],
        newText: "Clean the wall",
        oldText: "Paint the wall",
        op: "replace_text",
      }),
      target("old", {expectedRevision: 2, op: "delete"}),
    ];
    const first = await batch(owner, "agent-batch-key-0002", writes);
    expect(first).toMatchObject({
      isError: false,
      structured: {
        replayed: false,
        results: [
          {collection: "config", existed: false, id: "theme", op: "set", revision: 3},
          {collection: "board", existed: true, id: "plan", op: "replace_text", revision: 4},
          {collection: "board", existed: true, id: "old", op: "delete", revision: null},
        ],
      },
    });
    const result = batchSchema.parse(first.structured);
    expect((await batch(owner, "agent-batch-key-0002", writes)).structured)
      .toEqual({...result, replayed: true});
    expect(await read("board", "plan")).toMatchObject({
      document: {
        revision: 4,
        value: {body: "Clean the wall, then paint the door.", n: 1},
      },
    });

    // The tool for one text gives the same replacement and the same retry.
    const replacement = {
      artifactId: artifact.id,
      collection: "board",
      documentId: "plan",
      expectedRevision: 4,
      field: ["body"],
      idempotencyKey: "agent-replace-key-01",
      newText: "",
      oldText: ", then paint the door",
      scope: "shared",
    };
    const replaced = await client.mcp(member, "data_replace_text", replacement);
    expect(replaced).toMatchObject({
      isError: false,
      structured: {collection: "board", id: "plan", replayed: false, revision: 5},
    });
    expect((await client.mcp(member, "data_replace_text", replacement)).structured)
      .toMatchObject({replayed: true, revision: 5});
    expect(await read("board", "plan"))
      .toMatchObject({document: {value: {body: "Clean the wall."}}});

    // 60 documents need two batches.
    const names = Array.from({length: 60}, (_, index) => `item-${index}`);
    await Promise.all([
      ...names.map((name, index) =>
        writeFile(path.join(directory, `${name}.json`), JSON.stringify({index}))
      ),
      writeFile(path.join(directory, "notes.txt"), "This file is not a document."),
    ]);
    const imported = await importDirectory(member);
    expect({exitCode: imported.exitCode, stderr: imported.stderr})
      .toEqual({exitCode: 0, stderr: ""});
    expect(importSchema.parse(JSON.parse(imported.stdout))).toMatchObject({
      batches: [{documents: 50}, {documents: 10}],
      ignoredFiles: ["notes.txt"],
      remainingDocuments: 0,
      writtenDocuments: 60,
    });
    expect(imported.stdout).not.toContain(member.token);
    expect(await read("board", "item-59")).toMatchObject({document: {value: {index: 59}}});

    const repeated = await importDirectory(member);
    expect(repeated.exitCode).toBe(1);
    expect(repeated.stderr).toContain("DOCUMENT_CONFLICT (HTTP 409): File: item-0.json.");
    expect(repeated.stderr).toContain("--replace");
    await writeFile(path.join(directory, "item-59.json"), JSON.stringify({index: "new"}));
    expect(await importDirectory(member, "--replace")).toMatchObject({exitCode: 0});
    expect(await read("board", "item-59")).toMatchObject({document: {value: {index: "new"}}});
  }, 60_000);

  test("RTM-009-F: a refused write leaves every document and counter of the batch unchanged, and the failure has the index of the write", async () => {
    await batch(owner, "refused-batch-key-000", [write("kept", {value: {body: "a a b"}})]);
    const before = await usage();
    const replace = {field: ["body"], newText: "c", op: "replace_text"};
    const kept = z.object({document: z.object({revision: z.number()}).loose()}).loose()
      .parse(await read("board", "kept")).document;
    const refusals = await Promise.all(([
      ["DOCUMENT_CONFLICT", write("kept")],
      ["DATA_ACCESS_DENIED", write("theme", {collection: "config"})],
      ["RUNTIME_NOT_DECLARED", write("any", {collection: "unknown"})],
      ["TEXT_NOT_FOUND", target("kept", {...replace, expectedRevision: kept.revision, oldText: "z"})],
      ["TEXT_NOT_UNIQUE", target("kept", {...replace, expectedRevision: kept.revision, oldText: "a"})],
      // The caller can write this collection and cannot read it.
      ["DATA_ACCESS_DENIED", target("kept", {...replace, collection: "inbox", oldText: "a"})],
      ["DOCUMENT_TOO_LARGE", write("large", {value: {text: "x".repeat(256 * 1024)}})],
      ["INVALID_DOCUMENT", write("-invalid")],
      ["INVALID_DOCUMENT", write("first")],
    ] as const).map(async ([code, refused], index) => {
      const answer = await batch(member, `refused-batch-key-10${index}`, [
        write("first"),
        refused,
        write("last"),
      ]);
      return {
        code,
        failure: failureSchema.parse(answer.structured).error,
        isError: answer.isError,
      };
    }));
    expect(refusals.map(({failure, isError}) => [failure.code, failure.index, isError]))
      .toEqual(refusals.map(({code}) => [code, 1, true]));

    // The quota has space for some of these documents only.
    const space = maximumDocuments - before.documentCount;
    const filler = Array.from({length: 49}, (_, index) => write(`filler-${index}`));
    const fill = async (key: string, writes: readonly RequestBody[]) =>
      client.api(owner, "POST", `/api/v1/artifacts/${artifact.id}/data/batch`, {writes}, {
        idempotencyKey: key,
      });
    expect((await fill("refused-fill-key-0001", filler)).status).toBe(200);
    const over = await fill(
      "refused-fill-key-0002",
      filler.map(({documentId}) => write(`over-${documentId}`)),
    );
    expect(over.status).toBe(409);
    expect(failureSchema.parse(await over.json()).error)
      .toMatchObject({code: "DATA_QUOTA_EXCEEDED", index: space - filler.length});
    expect((await usage()).documentCount).toBe(before.documentCount + filler.length);
    expect(await read("board", "over-filler-0"))
      .toMatchObject({error: {code: "DOCUMENT_NOT_FOUND"}});

    // An import reports the batches that succeeded before the refused one.
    await Promise.all(filler.map(({documentId}) =>
      writeFile(path.join(directory, `item-6-${documentId}.json`), "{}")
    ));
    const partial = await importDirectory(member, "--replace");
    expect(partial.exitCode).toBe(1);
    expect(partial.stderr).toContain("DATA_QUOTA_EXCEEDED (HTTP 409)");
    const report = importSchema.parse(JSON.parse(partial.stdout));
    expect(report.writtenDocuments + report.remainingDocuments).toBe(109);
    expect(report.batches.length).toBeLessThan(3);

    await writeFile(path.join(directory, "broken.json"), "[1]");
    const broken = await importDirectory(member);
    expect(broken).toMatchObject({exitCode: 1, stdout: ""});
    expect(broken.stderr).toContain("The file is not a JSON object: broken.json");
  }, 60_000);

  test("RTM-009: a batch needs a key, a revision for each write of an API key, and 1 to 50 writes", async () => {
    const route = `/api/v1/artifacts/${artifact.id}/data/batch`;
    const statusOf = async (body: RequestBody, idempotencyKey = "rules-batch-key-0001") =>
      (await client.api(member, "POST", route, body, {idempotencyKey})).status;
    const {expectedRevision: _, ...noRevision} = write("rules");
    expect(await statusOf({writes: [write("rules")]}, "short")).toBe(422);
    expect(await statusOf({writes: []})).toBe(400);
    expect(await statusOf({writes: [noRevision]})).toBe(400);
    expect(await statusOf({writes: [write("rules", {op: "append"})]})).toBe(422);
    expect(await statusOf({writes: [write("rules", {extra: 1})]})).toBe(422);
    expect(await read("board", "rules")).toMatchObject({error: {code: "DOCUMENT_NOT_FOUND"}});
  });
});

function runCli(
  commandArguments: readonly string[],
  token: string,
): Promise<{
  readonly exitCode: number;
  readonly stderr: string;
  readonly stdout: string;
}> {
  return new Promise((resolve, reject) => {
    const child = spawn(
      path.join(repositoryRoot, "node_modules/.bin/tsx"),
      [path.join(repositoryRoot, "src/cli/main.ts"), ...commandArguments],
      {
        env: {...process.env, ARTIFACT_SERVER_API_TOKEN: token},
        stdio: ["ignore", "pipe", "pipe"],
      },
    );
    const stdout: Uint8Array[] = [];
    const stderr: Uint8Array[] = [];
    child.stdout.on("data", (chunk: Buffer) => stdout.push(chunk));
    child.stderr.on("data", (chunk: Buffer) => stderr.push(chunk));
    child.on("error", reject);
    child.on("close", (exitCode) => {
      resolve({
        exitCode: exitCode ?? -1,
        stderr: Buffer.concat(stderr).toString("utf8"),
        stdout: Buffer.concat(stdout).toString("utf8"),
      });
    });
  });
}
