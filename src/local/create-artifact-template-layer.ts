import {DateTime, Effect} from "effect";

import {ArtifactTemplateService} from "../application/artifact-template.js";
import type {ArtifactRuntime} from "../core/artifact-runtime.js";
import type {ArtifactTemplateRepository} from "../core/artifact-template.js";
import {ArtifactRepositoryFailure} from "../core/errors.js";
import type {Clock} from "../core/ports.js";

/** Concrete adapters behind templates. */
export interface ArtifactTemplateAdapters {
  readonly clock: Clock;
  readonly findRuntime: (
    projectId: string,
    artifactId: string,
  ) => Promise<ArtifactRuntime>;
  readonly templates: ArtifactTemplateRepository;
}

/** Build the template service over the selected persistence adapter. */
export function createArtifactTemplateLayer(
  {clock, findRuntime, templates}: ArtifactTemplateAdapters,
): ReturnType<typeof ArtifactTemplateService.layer> {
  return ArtifactTemplateService.layer({
    clock: {now: Effect.sync(() => DateTime.makeUnsafe(clock.now()))},
    findRuntime: (projectId, artifactId) => storageEffect(
      "findArtifactRuntime",
      () => findRuntime(projectId, artifactId),
    ),
    storage: {
      findOrigin: (artifactId) =>
        storageEffect("findArtifactOrigin", () => templates.findOrigin(artifactId)),
      findTemplate: (artifactId) => storageEffect(
        "findArtifactTemplate",
        () => templates.findTemplate(artifactId),
      ),
      listTemplates: (projectId, restrictedScope) => storageEffect(
        "listTemplates",
        () => templates.listTemplates(projectId, restrictedScope),
      ),
      setTemplate: (command) =>
        storageEffect("setArtifactTemplate", () => templates.setTemplate(command)),
    },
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
