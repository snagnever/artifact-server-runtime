import {Context, Effect, Layer} from "effect";

import {type AgentDispatchFailure, AgentDispatchService} from "./agent-dispatch.js";
import {
  ArtifactCapabilityService,
  type CapabilityCommand,
  type CapabilityFailure,
} from "./artifact-capability.js";
import {ArtifactVisibilityService} from "./artifact-visibility.js";
import {
  AuthorizationDenied,
  InvalidCapabilityRequest,
  RuntimeNotDeclared,
  VersionNotFound,
} from "../core/errors.js";
import {isInteractiveSessionPrincipal} from "../core/identity.js";
import {type AgentDispatchCreation, agentDispatchKinds} from "../core/model.js";
import {maximumPageMessageCharacters} from "../core/publishing-limits.js";

/** Input for a text that a page proposed and the person accepted. */
export interface SendFromPageCommand extends CapabilityCommand {
  /** The agent that the person selected. */
  readonly agentId: string;
  readonly idempotencyKey: string;
  readonly text: string;
  /** The version that the page belongs to. */
  readonly versionId: string;
}

/** Expected failures of a message from a page to an agent. */
export type PageMessageFailure =
  | AgentDispatchFailure
  | CapabilityFailure
  | InvalidCapabilityRequest
  | VersionNotFound;

interface PageMessageOperations {
  readonly send: (
    command: SendFromPageCommand,
  ) => Effect.Effect<AgentDispatchCreation, PageMessageFailure>;
}

/** Puts the message of a page in the mailbox of the agent that the person selected. */
export class PageMessageService extends Context.Service<
  PageMessageService,
  PageMessageOperations
>()("artifact-server/application/PageMessageService") {
  static readonly layer: Layer.Layer<
    PageMessageService,
    never,
    AgentDispatchService | ArtifactCapabilityService | ArtifactVisibilityService
  > = Layer.effect(
    PageMessageService,
    Effect.gen(function*() {
      const capabilities = yield* ArtifactCapabilityService;
      const dispatches = yield* AgentDispatchService;
      const visibility = yield* ArtifactVisibilityService;

      const send = Effect.fn("PageMessageService.send")(function*(
        {agentId, artifactId, idempotencyKey, principal, projectId, text, versionId}:
          SendFromPageCommand,
      ): Effect.fn.Return<AgentDispatchCreation, PageMessageFailure> {
        // Only a person can accept a text in Review.
        if (!isInteractiveSessionPrincipal(principal)) {
          return yield* new AuthorizationDenied({
            message: "Only a person in a browser session can send the message of a page.",
          });
        }
        const {artifact, settings} = yield* capabilities.requireCapability(
          {artifactId, principal, projectId},
          "presence",
        );
        if (settings.agent !== true) {
          return yield* new RuntimeNotDeclared({
            message: "The runtime declaration of the artifact does not name messages to an agent.",
          });
        }
        const trimmed = text.trim();
        if (trimmed.length < 1 || trimmed.length > maximumPageMessageCharacters) {
          return yield* new InvalidCapabilityRequest({
            message:
              `A message to an agent must have between 1 and ${maximumPageMessageCharacters} characters.`,
          });
        }
        const saved = yield* visibility.findVersionOf(artifact, versionId);
        if (saved === null) {
          return yield* new VersionNotFound({
            message: "The saved version does not exist on this artifact.",
          });
        }
        return yield* dispatches.sendPageMessage({
          agentId,
          content: {
            artifactId: artifact.id,
            artifactName: artifact.name,
            kind: agentDispatchKinds.pageMessage,
            text: trimmed,
            versionId: saved.version.id,
            versionNumber: saved.version.number,
          },
          dispatchId: null,
          idempotencyKey,
          principal,
          projectId: artifact.projectId,
        });
      });

      return PageMessageService.of({send});
    }),
  );
}
