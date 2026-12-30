import {DateTime, Effect} from "effect";

import {
  type GeneratorDependencies,
  GeneratorService,
} from "../application/generators.js";
import type {StagingStoragePort} from "../application/staged-upload.js";
import {ArtifactRepositoryFailure, StagingStorageFailure} from "../core/errors.js";
import type {GeneratorRepository} from "../core/generator.js";
import type {Clock} from "../core/ports.js";

/** Concrete adapters behind the generators of pages. */
export interface GeneratorAdapters
  extends Pick<GeneratorDependencies, "blobs" | "space" | "uploads">
{
  readonly clock: Clock;
  readonly generators: GeneratorRepository;
  readonly staging: Pick<StagingStoragePort, "open">;
}

/** Build the generator service over the selected storage adapters. */
export function createGeneratorLayer(
  {blobs, clock, generators, space, staging, uploads}: GeneratorAdapters,
): ReturnType<typeof GeneratorService.layer> {
  return GeneratorService.layer({
    blobs,
    space,
    clock: {now: Effect.sync(() => DateTime.makeUnsafe(clock.now()))},
    staging: {
      readBytes: Effect.fnUntraced(function*(upload, {entry, storageToken}) {
        const opened = yield* staging.open(upload.id, storageToken);
        return yield* Effect.tryPromise({
          try: async () => {
            if (opened.size !== entry.size) {
              await opened.body.cancel();
              throw new Error("A verified staged file changed before the save.");
            }
            return new Uint8Array(await new Response(opened.body).arrayBuffer());
          },
          catch: (cause) => new StagingStorageFailure({cause, operation: "open"}),
        });
      }),
    },
    storage: {
      deleteGenerators: (projectId, artifactId) => storageEffect(
        "deleteGenerators",
        () => generators.deleteGenerators(projectId, artifactId),
      ),
      findGenerator: (artifactId, versionId) => storageEffect(
        "findGenerator",
        () => generators.findGenerator(artifactId, versionId),
      ),
      saveGenerator: (command) => storageEffect(
        "saveGenerator",
        () => generators.saveGenerator(command),
      ),
    },
    uploads,
  });
}

function storageEffect<Result>(
  operation: ArtifactRepositoryFailure["operation"],
  run: () => Promise<Result>,
): Effect.Effect<Result, ArtifactRepositoryFailure> {
  return Effect.tryPromise({
    try: run,
    catch: (cause) => new ArtifactRepositoryFailure({cause, operation}),
  });
}
