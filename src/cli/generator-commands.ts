import {createHash} from "node:crypto";
import {mkdir, readdir, readFile, writeFile} from "node:fs/promises";
import path from "node:path";

import * as NodeFileSystem from "@effect/platform-node-shared/NodeFileSystem";
import {type Command, Option} from "commander";
import {Effect, Redacted} from "effect";
import {z} from "zod";

import {
  type PreparedPublication,
  prepareUpload,
  uploadFiles,
} from "../client/file-publication-client.js";
import {
  generatorFileProblem,
  inspectGeneratorCommand,
  inspectGeneratorFile,
} from "../core/generator-check.js";
import {parseManifestPath} from "../manifest/create-manifest.js";
import {
  authenticatedCliHttpClientLayer,
  type CliServerConnection,
  type CliServerConnectionOptions,
  resolveCliServerConnection,
} from "./cli-server-connection.js";
import {runCliEffect} from "./run-cli-effect.js";

interface GeneratorOptions extends CliServerConnectionOptions {
  readonly project?: string;
}

interface SaveOptions extends GeneratorOptions {
  readonly entry?: string;
  readonly expectedVersion: string;
  readonly keepOtherFiles: boolean;
  readonly run?: string;
}

interface GetOptions extends GeneratorOptions {
  readonly output?: string;
  readonly version?: string;
}

/** User-local configuration of the generator commands. */
export interface GeneratorCommandOptions {
  readonly defaultProfileDirectory: string;
}

const generatorSchema = z.object({
  files: z.array(z.object({
    path: z.string(),
    savedByYou: z.boolean(),
    sha256: z.string(),
  }).loose()),
  version: z.object({id: z.string()}).loose(),
}).loose();
const generatorAnswerSchema = z.object({generator: generatorSchema.nullable()});
const filePartSchema = z.object({
  content: z.string(),
  encoding: z.enum(["base64", "utf8"]),
  nextOffset: z.number().int().positive().nullable(),
}).loose();
const deletionSchema = z.object({deletedVersions: z.number()});
const failureSchema = z.object({
  error: z.object({code: z.string(), message: z.string()}).loose(),
}).loose();

type Generator = z.infer<typeof generatorSchema>;

/** Add the commands for the files that create a page again to the CLI. */
export function configureGeneratorCommands(
  program: Command,
  commandOptions: GeneratorCommandOptions,
): void {
  const generator = program
    .command("generator")
    .description(
      "Manage the private files that create a page again. Only people who can edit the artifact read them.",
    );
  const withConnection = (command: Command): Command => command
    .argument("<artifact-id>", "artifact ID")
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
    );

  withConnection(generator.command("save"))
    .description(
      "Save a script, or a directory with a script, its data, and its images. The command refuses passwords, keys, and hidden files before it sends a byte.",
    )
    .argument("<path>", "file or directory to save")
    .requiredOption("--expected-version <id>", "current version ID of the artifact")
    .option("--entry <path>", "text file that starts the generator")
    .option("--run <command>", "how to start the generator, in one line")
    .option("--keep-other-files", "keep the saved files that <path> does not have", false)
    .action(async (artifactId: string, inputPath: string, options: SaveOptions) => {
      const files = await runCliEffect(prepareUpload({
        entryPath: undefined,
        inputPath,
        needsPage: false,
        routingMode: "static",
      }));
      await refuseUnsafeFiles(files, options.run);
      const connection = await resolveCliServerConnection(options, "publish");
      const upload = await runCliEffect(uploadFiles(
        {apiToken: connection.apiToken, serverOrigin: connection.origin},
        files,
        options.project,
      ).pipe(
        Effect.provide(authenticatedCliHttpClientLayer),
        Effect.provide(NodeFileSystem.layer),
      ));
      const saved = await request(
        connection,
        generatorUrl(connection, artifactId, options),
        generatorAnswerSchema,
        {
          body: JSON.stringify({
            command: options.run ?? null,
            entryPath: options.entry ?? null,
            expectedCurrentVersionId: options.expectedVersion,
            keepOtherFiles: options.keepOtherFiles,
            uploadId: upload.uploadId,
          }),
          method: "PUT",
        },
      );
      console.log(JSON.stringify(saved, null, 2));
    });

  withConnection(generator.command("get"))
    .description("Show the saved files, or write them to a new directory. The command never runs them.")
    .option("--output <directory>", "new or empty directory for the files")
    .option("--version <id>", "saved version; the current version by default")
    .action(async (artifactId: string, options: GetOptions) => {
      const connection = await resolveCliServerConnection(options, "publish");
      const url = generatorUrl(connection, artifactId, options);
      if (options.version !== undefined) url.searchParams.set("versionId", options.version);
      const answer = await request(connection, url, generatorAnswerSchema);
      if (options.output !== undefined) {
        if (answer.generator === null) {
          throw new Error("This version has no generator. No file was written.");
        }
        await writeGenerator(
          path.resolve(options.output),
          answer.generator,
          (filePath, versionId) => readGeneratorFile(
            connection,
            generatorUrl(connection, artifactId, options, "/content"),
            filePath,
            versionId,
          ),
        );
      }
      if (answer.generator?.files.some(({savedByYou}) => !savedByYou) === true) {
        console.error(
          "Another account saved some of these files. Read them before you run them.",
        );
      }
      console.log(JSON.stringify(answer, null, 2));
    });

  withConnection(generator.command("delete"))
    .description("Delete the saved files for all versions. The page does not change.")
    .action(async (artifactId: string, options: GeneratorOptions) => {
      const connection = await resolveCliServerConnection(options, "publish");
      console.log(JSON.stringify(
        await request(
          connection,
          generatorUrl(connection, artifactId, options),
          deletionSchema,
          {method: "DELETE"},
        ),
        null,
        2,
      ));
    });
}

/** Apply the checks of the server before a secret can leave this computer. */
async function refuseUnsafeFiles(
  {files}: PreparedPublication,
  command: string | undefined,
): Promise<void> {
  // The names and the sizes come first, so that no large file is read.
  refuse(files.map((file) => generatorFileProblem(file.path, file.size)));
  refuse([
    ...await Promise.all(files.map(async (file) =>
      inspectGeneratorFile(file.path, await readFile(file.absolutePath)).problem
    )),
    command === undefined ? null : inspectGeneratorCommand(command).problem,
  ]);
}

function refuse(problems: readonly ({readonly message: string} | null)[]): void {
  const messages = problems.flatMap((problem) =>
    problem === null ? [] : [problem.message]
  );
  if (messages.length > 0) {
    throw new Error(`No file was sent. ${messages.join(" ")}`);
  }
}

/** Write the files to a directory that has no other file. */
async function writeGenerator(
  directory: string,
  generator: Generator,
  read: (filePath: string, versionId: string) => Promise<Buffer>,
): Promise<void> {
  await mkdir(directory, {recursive: true});
  if ((await readdir(directory)).length > 0) {
    throw new Error(`The output directory is not empty: ${directory}`);
  }
  await Promise.all(generator.files.map(async (file) => {
    // The rule for a path keeps each file in the directory.
    const target = path.join(directory, parseManifestPath(file.path));
    const bytes = await read(file.path, generator.version.id);
    if (createHash("sha256").update(bytes).digest("hex") !== file.sha256) {
      throw new Error(`The file changed during the download: ${file.path}`);
    }
    await mkdir(path.dirname(target), {recursive: true});
    await writeFile(target, bytes, {flag: "wx"});
  }));
}

async function readGeneratorFile(
  connection: CliServerConnection,
  url: URL,
  filePath: string,
  versionId: string,
  offset = 0,
): Promise<Buffer> {
  url.searchParams.set("path", filePath);
  url.searchParams.set("versionId", versionId);
  url.searchParams.set("offset", String(offset));
  const {content, encoding, nextOffset} = await request(connection, url, filePartSchema);
  const bytes = Buffer.from(content, encoding);
  return nextOffset === null ? bytes : Buffer.concat([
    bytes,
    await readGeneratorFile(connection, url, filePath, versionId, nextOffset),
  ]);
}

function generatorUrl(
  connection: CliServerConnection,
  artifactId: string,
  {project}: GeneratorOptions,
  route = "",
): URL {
  const url = new URL(
    `/api/v1/artifacts/${encodeURIComponent(artifactId)}/generator${route}`,
    connection.origin,
  );
  if (project !== undefined) url.searchParams.set("projectId", project);
  return url;
}

async function request<Answer>(
  {apiToken}: CliServerConnection,
  url: URL,
  schema: z.ZodType<Answer>,
  init: {readonly body?: string; readonly method?: "DELETE" | "PUT"} = {},
): Promise<Answer> {
  let response: Response;
  try {
    response = await fetch(url, {
      ...init,
      headers: {
        Authorization: `Bearer ${Redacted.value(apiToken)}`,
        "Content-Type": "application/json",
      },
      redirect: "error",
    });
  } catch (cause) {
    throw new Error("Artifact Server could not be reached.", {cause});
  }
  const body: unknown = await response.json().catch(() => null);
  if (response.status === 200) return schema.parse(body);
  const failure = failureSchema.safeParse(body);
  throw new Error(
    failure.success
      ? `${failure.data.error.code} (HTTP ${response.status}): ${failure.data.error.message}`
      : `Artifact Server answered with HTTP ${response.status}.`,
  );
}
