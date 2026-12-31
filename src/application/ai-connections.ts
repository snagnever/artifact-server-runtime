import {Context, DateTime, Effect, Layer} from "effect";

import {
  type AiConnection,
  type AiConnectionRepository,
  maximumConnectedApps,
  readAppName,
} from "../core/ai-connections.js";
import type {ArtifactRepositoryFailure, IdentityRepositoryFailure} from "../core/errors.js";
import {localApiTokenPrincipalId, type Principal, principalKinds} from "../core/identity.js";
import type {ApplicationClock} from "./application-clock.js";

/** An app sends many requests, so one write in this time is sufficient. */
const recordIntervalMilliseconds = 5 * 60 * 1_000;

/** The most pairs of person and app that one process remembers. */
const maximumRememberedConnections = 10_000;

/** Persistence required by the connections, as effects. */
export type AiConnectionStorage = {
  readonly [Operation in keyof AiConnectionRepository]: (
    ...input: Parameters<AiConnectionRepository[Operation]>
  ) => Effect.Effect<
    Awaited<ReturnType<AiConnectionRepository[Operation]>>,
    ArtifactRepositoryFailure
  >;
};

/** Dependencies used to construct the operations of the connections. */
export interface AiConnectionDependencies {
  readonly clock: ApplicationClock;
  /** Whether the member is the first administrator, who owns a local server. */
  readonly isServerOwner: (
    memberId: string,
  ) => Effect.Effect<boolean, IdentityRepositoryFailure>;
  readonly storage: AiConnectionStorage;
}

interface AiConnectionOperations {
  /** List the AI apps of the caller. Nobody reads the apps of another person. */
  readonly list: (
    principal: Principal,
  ) => Effect.Effect<
    readonly AiConnection[],
    ArtifactRepositoryFailure | IdentityRepositoryFailure
  >;
  /** Record that an app used the MCP server with the credential of a person. */
  readonly record: (
    principal: Principal,
    appName: string,
  ) => Effect.Effect<void, ArtifactRepositoryFailure>;
}

/**
 * Keeps which AI apps each person connected, so that Review can show the first
 * steps to a person without one. It keeps no request and no content.
 */
export class AiConnectionService extends Context.Service<
  AiConnectionService,
  AiConnectionOperations
>()("artifact-server/application/AiConnectionService") {
  /** Construct the operations over deployment-neutral persistence. */
  static readonly layer = (
    dependencies: AiConnectionDependencies,
  ): Layer.Layer<AiConnectionService> =>
    Layer.sync(AiConnectionService, () => makeAiConnectionService(dependencies));
}

function makeAiConnectionService(
  {clock, isServerOwner, storage}: AiConnectionDependencies,
): AiConnectionOperations {
  const recordedAt = new Map<string, number>();

  const list = Effect.fn("AiConnectionService.list")(function*(principal: Principal) {
    const person = personOf(principal);
    // The bridge on the computer of the server uses the local token of its owner.
    return yield* storage.listAiConnections(
      (yield* isServerOwner(person)) ? [person, localApiTokenPrincipalId] : [person],
    );
  });

  const record = Effect.fn("AiConnectionService.record")(
    function*(principal: Principal, appName: string) {
      const app = readAppName(appName);
      if (app === null) return;
      const now = yield* clock.now;
      const principalId = personOf(principal);
      const key = JSON.stringify([principalId, app]);
      const last = recordedAt.get(key);
      const time = DateTime.toEpochMillis(now);
      if (last !== undefined && time - last < recordIntervalMilliseconds) return;
      yield* storage.recordAiConnection({
        app,
        connectedAt: DateTime.formatIso(now),
        maximumApps: maximumConnectedApps,
        principalId,
      });
      if (recordedAt.size >= maximumRememberedConnections) recordedAt.clear();
      recordedAt.set(key, time);
    },
  );

  return AiConnectionService.of({list, record});
}

/** The key of a service works for the person who issued it. The key of a person works for that person. */
function personOf({authorizedByPrincipalId, id, kind}: Principal): string {
  return kind === principalKinds.service ? authorizedByPrincipalId ?? id : id;
}
