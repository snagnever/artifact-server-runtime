import {Context, Effect, Layer} from "effect";

import {
  ArtifactCapabilityService,
  type CapabilityCommand,
  type CapabilityFailure,
} from "./artifact-capability.js";
import {
  type ArtifactTextFailure,
  ArtifactTextService,
  type TextFileInput,
} from "./artifact-text.js";
import {AuthorizationDenied} from "../core/errors.js";
import {isInteractiveSessionPrincipal} from "../core/identity.js";
import type {PublishedVersion} from "../core/model.js";

/** Input for a new version that a page made and the person accepted. */
export interface PublishFromPageCommand extends CapabilityCommand {
  /** The version that the page belongs to. */
  readonly expectedCurrentVersionId: string;
  readonly files: readonly TextFileInput[];
  readonly idempotencyKey: string;
  readonly remove: readonly string[];
}

/** Expected failures of a publication from a page. */
export type PagePublicationFailure = ArtifactTextFailure | CapabilityFailure;

interface PagePublicationOperations {
  readonly publish: (
    command: PublishFromPageCommand,
  ) => Effect.Effect<PublishedVersion, PagePublicationFailure>;
}

/** Publishes a version for a page, with the rights of the person who uses it. */
export class PagePublicationService extends Context.Service<
  PagePublicationService,
  PagePublicationOperations
>()("artifact-server/application/PagePublicationService") {
  /** Construct the service from the capability check and the text rules. */
  static readonly layer: Layer.Layer<
    PagePublicationService,
    never,
    ArtifactCapabilityService | ArtifactTextService
  > = Layer.effect(
    PagePublicationService,
    Effect.gen(function*() {
      const capabilities = yield* ArtifactCapabilityService;
      const texts = yield* ArtifactTextService;

      const publish = Effect.fn("PagePublicationService.publish")(function*(
        {artifactId, expectedCurrentVersionId, files, idempotencyKey, principal, projectId, remove}:
          PublishFromPageCommand,
      ): Effect.fn.Return<PublishedVersion, PagePublicationFailure> {
        // The record names a person who accepted the change in Review. An API
        // key has the ordinary publication tools, and no page acts with it.
        if (!isInteractiveSessionPrincipal(principal)) {
          return yield* new AuthorizationDenied({
            message: "Only a person in a browser session can publish from a page.",
          });
        }
        const {artifact} = yield* capabilities.requireCapability(
          {artifactId, principal, projectId},
          "publish",
        );
        return yield* texts.publishText({
          entryPath: null,
          files,
          idempotencyKey,
          principal,
          projectId: artifact.projectId,
          routingMode: null,
          source: "page",
          target: {
            artifactId: artifact.id,
            expectedCurrentVersionId,
            keepOtherFiles: true,
            kind: "new_version",
            remove,
          },
        });
      });

      return PagePublicationService.of({publish});
    }),
  );
}
