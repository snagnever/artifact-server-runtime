import {DateTime, Effect} from "effect";

import {
  AiConnectionService,
  type AiConnectionStorage,
} from "../application/ai-connections.js";
import type {AiConnectionRepository} from "../core/ai-connections.js";
import {ArtifactRepositoryFailure} from "../core/errors.js";
import type {Clock} from "../core/ports.js";
import {createServerOwnerCheck, type ServerOwnerAdapters} from "./server-owner.js";

/** Concrete adapters behind the connections of AI apps. */
export interface AiConnectionAdapters extends ServerOwnerAdapters {
  readonly clock: Clock;
  readonly connections: AiConnectionRepository;
}

const stored = <Value>(
  operation: keyof AiConnectionStorage,
  run: () => Promise<Value>,
) => Effect.tryPromise({
  try: run,
  catch: (cause) => new ArtifactRepositoryFailure({cause, operation}),
});

/** Build the connection service over the selected persistence adapters. */
export function createAiConnectionLayer(
  {clock, connections, ...owner}: AiConnectionAdapters,
): ReturnType<typeof AiConnectionService.layer> {
  return AiConnectionService.layer({
    clock: {now: Effect.sync(() => DateTime.makeUnsafe(clock.now()))},
    isServerOwner: createServerOwnerCheck(owner),
    storage: {
      listAiConnections: (principalIds) =>
        stored("listAiConnections", () => connections.listAiConnections(principalIds)),
      recordAiConnection: (command) =>
        stored("recordAiConnection", () => connections.recordAiConnection(command)),
    },
  });
}
