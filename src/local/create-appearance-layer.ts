import {DateTime, Effect} from "effect";

import {AppearanceService} from "../application/appearance.js";
import type {AppearanceRepository} from "../core/appearance.js";
import {ArtifactRepositoryFailure} from "../core/errors.js";
import type {Clock} from "../core/ports.js";

/** Concrete adapters behind the appearance of the installation. */
export interface AppearanceAdapters {
  readonly appearance: AppearanceRepository;
  readonly clock: Clock;
}

/** Build the appearance service over the selected persistence adapter. */
export function createAppearanceLayer(
  {appearance, clock}: AppearanceAdapters,
): ReturnType<typeof AppearanceService.layer> {
  return AppearanceService.layer({
    clock: {now: Effect.sync(() => DateTime.makeUnsafe(clock.now()))},
    storage: {
      findAppearance: () => attempt("findAppearance", () => appearance.findAppearance()),
      findAppearanceLogo: (mode) =>
        attempt("findAppearanceLogo", () => appearance.findAppearanceLogo(mode)),
      setAppearance: (command) =>
        attempt("setAppearance", () => appearance.setAppearance(command)),
      setAppearanceLogo: (command) =>
        attempt("setAppearanceLogo", () => appearance.setAppearanceLogo(command)),
    },
  });
}

function attempt<Value>(
  operation: ArtifactRepositoryFailure["operation"],
  run: () => Promise<Value>,
): Effect.Effect<Value, ArtifactRepositoryFailure> {
  return Effect.tryPromise({
    try: run,
    catch: (cause) => new ArtifactRepositoryFailure({cause, operation}),
  });
}
