import {randomBytes} from "node:crypto";
import {readdir, readFile} from "node:fs/promises";
import path from "node:path";
import {setTimeout} from "node:timers/promises";

import {Option, type Command} from "commander";
import {Redacted} from "effect";
import {z} from "zod";

import {maximumDocumentPageSize} from "../application/artifact-data.js";
import {
  batchOperations,
  maximumBatchBytes,
  maximumBatchWrites,
} from "../application/document-batch.js";
import {documentScopes} from "../core/artifact-data.js";
import {
  type CliServerConnection,
  resolveCliServerConnection,
} from "./cli-server-connection.js";

interface ImportOptions {
  readonly artifact: string;
  readonly collection: string;
  readonly data: string;
  readonly profile?: string;
  readonly profileData: string;
  readonly project?: string;
  readonly replace: boolean;
  readonly server?: string;
  readonly tokenFile?: string;
}

/** User-local configuration of the data commands. */
export interface DataCommandOptions {
  readonly defaultProfileDirectory: string;
}

interface ImportFile {
  readonly documentId: string;
  readonly name: string;
  readonly sizeBytes: number;
  readonly value: z.infer<typeof documentValueSchema>;
}

const documentExtension = ".json";

/** How often one batch waits for the limit of writes per minute. */
const maximumRateWaits = 5;
const maximumWaitSeconds = 120;
const documentValueSchema = z.record(z.string(), z.unknown());
const batchResponseSchema = z.object({
  results: z.array(z.object({}).loose()),
}).loose();
const documentPageSchema = z.object({
  documents: z.array(
    z.object({id: z.string(), revision: z.number().int().positive()}).loose(),
  ),
  nextCursor: z.string().nullable(),
}).loose();
const failureSchema = z.object({
  error: z.object({
    code: z.string(),
    index: z.number().int().nonnegative().optional(),
    message: z.string(),
  }).loose(),
}).loose();

type ServerFailure = z.infer<typeof failureSchema>["error"];

/** Add the commands for the documents of an artifact to the CLI. */
export function configureDataCommands(
  program: Command,
  commandOptions: DataCommandOptions,
): void {
  program
    .command("data")
    .description("Manage the documents of an artifact.")
    .command("import")
    .description(
      "Write each .json file of a directory as one document of a shared collection. The file name without .json is the document ID. Each batch of up to 50 documents succeeds or fails as a whole.",
    )
    .argument("<directory>", "directory with the .json files")
    .requiredOption("--artifact <id>", "artifact ID")
    .requiredOption("--collection <name>", "shared collection of the artifact")
    .addOption(
      new Option("--replace", "replace documents that already exist").default(false),
    )
    .addOption(new Option("--project <id>", "project ID; optional when one active project exists"))
    .addOption(
      new Option("--server <origin>", "Artifact Server origin")
        .env("ARTIFACT_SERVER_URL"),
    )
    .addOption(
      new Option("--data <directory>", "local Artifact Server data directory")
        .default(".artifact-server"),
    )
    .addOption(
      new Option("--token-file <path>", "file containing an Artifact Server API token"),
    )
    .addOption(new Option("--profile <name>", "saved Artifact Server profile"))
    .addOption(
      new Option("--profile-data <directory>", "user-local CLI profile directory")
        .default(commandOptions.defaultProfileDirectory)
        .env("ARTIFACT_SERVER_HOME"),
    )
    .action(async (directory: string, options: ImportOptions) => {
      // Read every file first, so an invalid file stops the import early.
      const {files, ignored} = await readImportFiles(path.resolve(directory));
      const connection = await resolveCliServerConnection(options, "publish");
      const revisions = options.replace
        ? await readRevisions(connection, options, null)
        : new Map<string, number>();
      const batches = batchesOf(files);
      const failure = await sendBatches(connection, options, batches, revisions, 0);
      const written = failure === null ? batches : batches.slice(0, failure.batch);
      console.log(JSON.stringify({
        artifactId: options.artifact,
        batches: written.map((batch) => ({documents: batch.length})),
        collection: options.collection,
        ignoredFiles: ignored,
        remainingDocuments: files.length - written.flat().length,
        writtenDocuments: written.flat().length,
      }, null, 2));
      if (failure !== null) {
        throw new Error(
          `Batch ${failure.batch + 1} of ${batches.length} failed and wrote nothing. ${failure.message}`,
        );
      }
    });
}

async function readImportFiles(directory: string): Promise<{
  readonly files: readonly ImportFile[];
  readonly ignored: readonly string[];
}> {
  const entries = await readdir(directory, {withFileTypes: true});
  const [names, ignored] = [true, false].map((isDocument) =>
    entries.filter((entry) =>
      (entry.isFile() && entry.name.endsWith(documentExtension)) === isDocument
    ).map(({name}) => name).toSorted()
  );
  if (names === undefined || names.length === 0) {
    throw new Error(`The directory has no ${documentExtension} file: ${directory}`);
  }
  return {
    files: await Promise.all(names.map((name) => readImportFile(directory, name))),
    ignored: ignored ?? [],
  };
}

async function readImportFile(
  directory: string,
  name: string,
): Promise<ImportFile> {
  const text = await readFile(path.join(directory, name), "utf8");
  let value: ImportFile["value"];
  try {
    value = documentValueSchema.parse(JSON.parse(text));
  } catch {
    throw new Error(`The file is not a JSON object: ${name}`);
  }
  return {
    documentId: name.slice(0, -documentExtension.length),
    name,
    sizeBytes: Buffer.byteLength(JSON.stringify([value]), "utf8"),
    value,
  };
}

/** Fill each batch up to the limits of the server. */
function batchesOf(
  files: readonly ImportFile[],
): readonly (readonly ImportFile[])[] {
  const batches: ImportFile[][] = [];
  let bytes = 0;
  for (const file of files) {
    const batch = batches.at(-1);
    bytes += file.sizeBytes;
    if (
      batch === undefined || batch.length === maximumBatchWrites ||
      bytes > maximumBatchBytes
    ) {
      batches.push([file]);
      bytes = file.sizeBytes;
    } else {
      batch.push(file);
    }
  }
  return batches;
}

interface ImportFailure {
  /** The position of the batch that failed. The first batch has position 0. */
  readonly batch: number;
  readonly message: string;
}

/** Send the batches in order, and stop at the first one that fails. */
async function sendBatches(
  connection: CliServerConnection,
  options: ImportOptions,
  batches: readonly (readonly ImportFile[])[],
  revisions: ReadonlyMap<string, number>,
  position: number,
): Promise<ImportFailure | null> {
  const files = batches[position];
  if (files === undefined) return null;
  const message = await sendBatch(connection, options, files, revisions);
  return message === null
    ? sendBatches(connection, options, batches, revisions, position + 1)
    : {batch: position, message};
}

/** Write one batch. Returns null, or the reason why the server refused it. */
async function sendBatch(
  connection: CliServerConnection,
  options: ImportOptions,
  files: readonly ImportFile[],
  revisions: ReadonlyMap<string, number>,
): Promise<string | null> {
  // The key makes a new attempt safe if the first response was lost.
  const idempotencyKey = randomBytes(24).toString("base64url");
  const body = JSON.stringify({
    writes: files.map(({documentId, value}) => ({
      collection: options.collection,
      documentId,
      expectedRevision: revisions.get(documentId) ?? 0,
      op: batchOperations.set,
      scope: documentScopes.shared,
      value,
    })),
  });
  const request = {
    body,
    headers: {
      ...authorization(connection),
      "Content-Type": "application/json",
      "Idempotency-Key": idempotencyKey,
    },
    method: "POST",
    redirect: "error",
  } as const;
  const url = dataUrl(connection, options, "batch");
  let response: Response;
  try {
    response = await sendWithinRate(url, request);
  } catch {
    return "Artifact Server could not be reached. Import again with --replace, because the server can have applied the batch.";
  }
  if (response.status === 200) {
    const {results} = batchResponseSchema.parse(await response.json());
    return results.length === files.length
      ? null
      : "Artifact Server returned an invalid result.";
  }
  const failure = await failureOf(response);
  if (failure === null) return `Artifact Server answered with HTTP ${response.status}.`;
  const {code, index, message} = failure;
  const file = index === undefined ? undefined : files[index];
  const place = file === undefined ? "" : ` File: ${file.name}.`;
  const hint = code === "DOCUMENT_CONFLICT" && !options.replace
    ? " Use --replace to replace documents that already exist."
    : "";
  return `${code} (HTTP ${response.status}):${place} ${message}${hint}`;
}

/** Send a request again after a lost response, or when the rate allows it. */
async function sendWithinRate(
  url: URL,
  request: RequestInit,
  waits = 0,
): Promise<Response> {
  const response = await fetch(url, request).catch(() => fetch(url, request));
  const seconds = Number(response.headers.get("Retry-After"));
  if (
    response.status !== 429 || waits === maximumRateWaits ||
    !Number.isInteger(seconds) || seconds < 1 || seconds > maximumWaitSeconds
  ) {
    return response;
  }
  console.error(
    `The limit of writes per minute is reached. The import continues in ${seconds} seconds.`,
  );
  await setTimeout(seconds * 1000);
  return sendWithinRate(url, request, waits + 1);
}

/** Read the revision of each document that the collection already has. */
async function readRevisions(
  connection: CliServerConnection,
  options: ImportOptions,
  cursor: string | null,
): Promise<ReadonlyMap<string, number>> {
  const url = dataUrl(
    connection,
    options,
    `${documentScopes.shared}/${encodeURIComponent(options.collection)}`,
  );
  url.searchParams.set("limit", String(maximumDocumentPageSize));
  if (cursor !== null) url.searchParams.set("cursor", cursor);
  const response = await fetch(url, {
    headers: authorization(connection),
    redirect: "error",
  });
  if (response.status !== 200) {
    const failure = await failureOf(response);
    throw new Error(
      failure === null
        ? `Artifact Server answered with HTTP ${response.status}.`
        : `${failure.code} (HTTP ${response.status}): ${failure.message}`,
    );
  }
  const {documents, nextCursor} = documentPageSchema.parse(await response.json());
  const revisions = documents.map(({id, revision}) => [id, revision] as const);
  return new Map(
    nextCursor === null
      ? revisions
      : [...revisions, ...await readRevisions(connection, options, nextCursor)],
  );
}

function dataUrl(
  connection: CliServerConnection,
  options: ImportOptions,
  route: string,
): URL {
  const url = new URL(
    `/api/v1/artifacts/${encodeURIComponent(options.artifact)}/data/${route}`,
    connection.origin,
  );
  if (options.project !== undefined) {
    url.searchParams.set("projectId", options.project);
  }
  return url;
}

function authorization({apiToken}: CliServerConnection) {
  return {Authorization: `Bearer ${Redacted.value(apiToken)}`};
}

async function failureOf(response: Response): Promise<ServerFailure | null> {
  try {
    return failureSchema.parse(await response.json()).error;
  } catch {
    return null;
  }
}
