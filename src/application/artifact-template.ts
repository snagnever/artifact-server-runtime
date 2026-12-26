import {createHash} from "node:crypto";

import {Context, DateTime, Effect, Layer} from "effect";

import {type ArtifactRuntime, managesArtifactRuntime} from "../core/artifact-runtime.js";
import {
  type ArtifactTemplateRepository,
  type ListedTemplate,
  maximumProjectTemplates,
  maximumTemplateDescriptionLength,
  type TemplateOrigin,
} from "../core/artifact-template.js";
import {
  type ArtifactRepositoryFailure,
  AuthorizationDenied,
  type InvalidFileInput,
  InvalidTemplateDescription,
  LibraryLimitReached,
  TemplateNotFound,
} from "../core/errors.js";
import type {Principal} from "../core/identity.js";
import {
  accessSettings,
  type ArtifactVersion,
  type PublishedVersion,
  type ReviewMode,
} from "../core/model.js";
import type {ApplicationClock} from "./application-clock.js";
import {parseTextFiles, type TextFileInput} from "./artifact-text.js";
import {ArtifactVisibilityService} from "./artifact-visibility.js";
import {
  type AuthorizationOperations,
  AuthorizationService,
} from "./authorization.js";
import {parseIdempotencyKey} from "./idempotency-key.js";
import {
  type ProjectManagementFailure,
  ProjectManagementService,
} from "./project-management.js";
import {
  type PublishArtifactFailure,
  PublishArtifactService,
} from "./publish-artifact.js";
import {makeVersionBases, prepareVersion} from "./version-base.js";

// eslint-disable-next-line no-control-regex
const controlCharacter = /[\u0000-\u0009\u000b-\u001f\u007f-\u009f]/u;

/** The caller and the project of one template operation. */
export interface TemplateListCommand {
  readonly principal: Principal;
  readonly projectId: string | null;
}

/** Input for an operation on one artifact that can be a template. */
export interface TemplateCommand extends TemplateListCommand {
  readonly artifactId: string;
}

/** Input for creating an artifact from the current version of a template. */
export interface CreateFromTemplateCommand extends TemplateListCommand {
  /** Text files that replace files of the template or add to them. */
  readonly files: readonly TextFileInput[];
  readonly idempotencyKey: string;
  readonly name: string;
  readonly templateArtifactId: string;
  /** Null selects the project of the new artifact. */
  readonly templateProjectId: string | null;
}

/** The mark of one artifact. */
export interface TemplateMark {
  readonly artifactId: string;
  /** Null if the artifact is no template. */
  readonly description: string | null;
}

/** The template facts of one artifact that a caller can read. */
export interface TemplateState extends TemplateMark {
  /** Null without a template, or if the caller cannot read the template. */
  readonly origin: TemplateOrigin | null;
}

/** One template with everything that a new artifact gets from it. */
export interface TemplateDetails {
  readonly current: ArtifactVersion;
  readonly description: string;
  readonly name: string;
  readonly reviewMode: ReviewMode;
  readonly runtime: ArtifactRuntime;
  readonly tags: readonly string[];
}

/** Persistence required by templates, as effects. */
export type ArtifactTemplateStorage = {
  readonly [Operation in keyof ArtifactTemplateRepository]: (
    ...input: Parameters<ArtifactTemplateRepository[Operation]>
  ) => Effect.Effect<
    Awaited<ReturnType<ArtifactTemplateRepository[Operation]>>,
    ArtifactRepositoryFailure
  >;
};

/** Dependencies used to construct the template operations. */
export interface ArtifactTemplateDependencies {
  readonly clock: ApplicationClock;
  readonly findRuntime: (
    projectId: string,
    artifactId: string,
  ) => Effect.Effect<ArtifactRuntime, ArtifactRepositoryFailure>;
  readonly storage: ArtifactTemplateStorage;
}

/** Expected failures of the template operations. */
export type ArtifactTemplateFailure =
  | InvalidFileInput
  | InvalidTemplateDescription
  | LibraryLimitReached
  | ProjectManagementFailure
  | PublishArtifactFailure
  | TemplateNotFound;

interface ArtifactTemplateOperations {
  readonly createFromTemplate: (
    command: CreateFromTemplateCommand,
  ) => Effect.Effect<PublishedVersion, ArtifactTemplateFailure>;
  /** Read the mark of an artifact and the template that it comes from. */
  readonly getState: (
    command: TemplateCommand,
  ) => Effect.Effect<TemplateState, ArtifactTemplateFailure>;
  readonly getTemplate: (
    command: TemplateCommand,
  ) => Effect.Effect<TemplateDetails, ArtifactTemplateFailure>;
  readonly listTemplates: (
    command: TemplateListCommand,
  ) => Effect.Effect<readonly ListedTemplate[], ArtifactTemplateFailure>;
  /** Mark an artifact as a template, or remove the mark with null. */
  readonly setTemplate: (
    command: TemplateCommand & {readonly description: string | null},
  ) => Effect.Effect<TemplateMark, ArtifactTemplateFailure>;
}

/** Marks artifacts as templates and creates independent artifacts from them. */
export class ArtifactTemplateService extends Context.Service<
  ArtifactTemplateService,
  ArtifactTemplateOperations
>()("artifact-server/application/ArtifactTemplateService") {
  /** Construct the template operations over deployment-neutral persistence. */
  static readonly layer = (
    dependencies: ArtifactTemplateDependencies,
  ): Layer.Layer<
    ArtifactTemplateService,
    never,
    | ArtifactVisibilityService
    | AuthorizationService
    | ProjectManagementService
    | PublishArtifactService
  > =>
    Layer.effect(
      ArtifactTemplateService,
      Effect.gen(function*() {
        return makeArtifactTemplateService(
          dependencies,
          yield* AuthorizationService,
          yield* ProjectManagementService,
          yield* PublishArtifactService,
          yield* ArtifactVisibilityService,
        );
      }),
    );
}

function makeArtifactTemplateService(
  {clock, findRuntime, storage}: ArtifactTemplateDependencies,
  authorization: AuthorizationOperations,
  projects: ProjectManagementService["Service"],
  publish: PublishArtifactService["Service"],
  visibility: ArtifactVisibilityService["Service"],
): ArtifactTemplateOperations {
  const {resolveProject} = makeVersionBases(authorization, projects, visibility);

  const requireArtifact = Effect.fn("ArtifactTemplateService.requireArtifact")(
    function*({artifactId, principal, projectId}: TemplateCommand) {
      const project = yield* resolveProject(principal, projectId);
      return yield* visibility.requireArtifact(principal, project.id, artifactId);
    },
  );

  const getTemplate = Effect.fn("ArtifactTemplateService.getTemplate")(
    function*(command: TemplateCommand) {
      const {principal} = command;
      const artifact = yield* requireArtifact(command);
      yield* authorization.requireArtifactRead(principal);
      const description = yield* storage.findTemplate(artifact.id);
      const current = yield* visibility.findVersionOf(
        artifact,
        artifact.currentVersionId,
      );
      if (description === null || current === null) {
        return yield* new TemplateNotFound({
          message: "The artifact is not a template. template_list lists the templates of a project.",
        });
      }
      return {
        current,
        description,
        name: artifact.name,
        reviewMode: artifact.reviewMode,
        runtime: yield* findRuntime(artifact.projectId, artifact.id),
        tags: artifact.tags,
      };
    },
  );

  const listTemplates = Effect.fn("ArtifactTemplateService.listTemplates")(
    function*({principal, projectId}: TemplateListCommand) {
      yield* authorization.requireArtifactListing(principal);
      const project = yield* resolveProject(principal, projectId);
      return yield* storage.listTemplates(
        project.id,
        visibility.listingScope(principal),
      );
    },
  );

  const setTemplate = Effect.fn("ArtifactTemplateService.setTemplate")(
    function*(command: TemplateCommand & {readonly description: string | null}) {
      const {principal} = command;
      const artifact = yield* requireArtifact(command);
      yield* authorization.requireArtifactManagement(principal);
      if (!managesArtifactRuntime(principal, artifact)) {
        return yield* new AuthorizationDenied({
          message:
            "Only the artifact's owner or an administrator can change its template mark.",
        });
      }
      const description = command.description === null
        ? null
        : yield* parseDescription(command.description);
      const saved = yield* storage.setTemplate({
        artifactId: artifact.id,
        author: {
          authorizedByPrincipalId: principal.authorizedByPrincipalId,
          changedAt: DateTime.formatIso(yield* clock.now),
          principalId: principal.id,
        },
        description,
        maximumTemplates: maximumProjectTemplates,
        projectId: artifact.projectId,
      });
      if (!saved) {
        return yield* new LibraryLimitReached({
          message: `A project can have at most ${maximumProjectTemplates} templates.`,
        });
      }
      return {artifactId: artifact.id, description};
    },
  );

  const getState = Effect.fn("ArtifactTemplateService.getState")(
    function*(command: TemplateCommand) {
      const artifact = yield* requireArtifact(command);
      yield* authorization.requireArtifactRead(command.principal);
      const [description, origin] = yield* Effect.all([
        storage.findTemplate(artifact.id),
        storage.findOrigin(artifact.id),
      ], {concurrency: 2});
      // A hidden or deleted template answers like an artifact without one.
      const readable = origin === null
        ? null
        : yield* visibility.requireArtifact(
          command.principal,
          origin.projectId,
          origin.artifactId,
        ).pipe(
          Effect.as(origin),
          Effect.catchTag("ArtifactNotFound", () => Effect.succeed(null)),
        );
      return {artifactId: artifact.id, description, origin: readable};
    },
  );

  const createFromTemplate = Effect.fn(
    "ArtifactTemplateService.createFromTemplate",
  )(function*(command: CreateFromTemplateCommand) {
    const {name, principal, templateArtifactId} = command;
    yield* authorization.requireArtifactCreation(principal);
    const project = yield* resolveProject(principal, command.projectId);
    const written = command.files.length === 0
      ? []
      : yield* parseTextFiles(command.files);
    const inputDigest = createHash("sha256").update(JSON.stringify({
      files: written.map(({entry}) => [entry.path, entry.mediaType, entry.sha256]),
      name,
      operation: "create_from_template",
      principalId: principal.id,
      projectId: project.id,
      templateArtifactId,
    })).digest("hex");
    // An exact retry gets its result also after a change of the template.
    const replayed = yield* visibility.findReplayedPublication(
      principal,
      project.id,
      yield* parseIdempotencyKey(command.idempotencyKey),
      inputDigest,
    );
    if (replayed !== null) return replayed;

    const template = yield* getTemplate({
      artifactId: templateArtifactId,
      principal,
      projectId: command.templateProjectId ?? project.id,
    });
    const {manifest, version} = template.current;
    const {declaration, declarationHash} = template.runtime;
    const replaced = new Set(written.map(({entry}) => entry.path));
    const prepared = yield* prepareVersion({
      entryPath: manifest.entryPath,
      routingMode: manifest.routingMode,
      stored: manifest.entries.filter(({path}) => !replaced.has(path)),
      written,
    });
    return yield* publish.publishPreparedNew({
      ...prepared,
      accessSetting: accessSettings.accountRequired,
      idempotencyKey: command.idempotencyKey,
      name,
      principal,
      projectId: project.id,
      reviewMode: template.reviewMode,
      source: {kind: "stored_files"},
      tags: template.tags,
      template: {
        artifactId: templateArtifactId,
        inputDigest,
        runtime: declaration === null || declarationHash === null
          ? null
          : {declaration, declarationHash},
        versionId: version.id,
      },
    });
  });

  return ArtifactTemplateService.of({
    createFromTemplate,
    getState,
    getTemplate,
    listTemplates,
    setTemplate,
  });
}

function parseDescription(
  input: string,
): Effect.Effect<string, InvalidTemplateDescription> {
  const description = input.normalize("NFC").trim();
  const {length} = Array.from(description);
  return length >= 1 && length <= maximumTemplateDescriptionLength &&
      description.isWellFormed() && !controlCharacter.test(description)
    ? Effect.succeed(description)
    : Effect.fail(new InvalidTemplateDescription({
      message:
        `A template description must have 1 to ${maximumTemplateDescriptionLength} characters and no control characters.`,
    }));
}
