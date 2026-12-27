import {DateTime, Effect} from "effect";

import {DesignSystemService} from "../application/design-systems.js";
import type {DesignSystemRepository} from "../core/design-system.js";
import {ArtifactRepositoryFailure} from "../core/errors.js";
import type {Clock} from "../core/ports.js";

/** Concrete adapters behind design systems. */
export interface DesignSystemAdapters {
  readonly clock: Clock;
  readonly designSystems: DesignSystemRepository;
}

/** Build the design system service over the selected persistence adapter. */
export function createDesignSystemLayer(
  {clock, designSystems}: DesignSystemAdapters,
): ReturnType<typeof DesignSystemService.layer> {
  return DesignSystemService.layer({
    clock: {now: Effect.sync(() => DateTime.makeUnsafe(clock.now()))},
    storage: {
      listDesignSystems: (restrictedScope, limit) => Effect.tryPromise({
        try: () => designSystems.listDesignSystems(restrictedScope, limit),
        catch: (cause) =>
          new ArtifactRepositoryFailure({cause, operation: "listDesignSystems"}),
      }),
      setDesignSystem: (command) => Effect.tryPromise({
        try: () => designSystems.setDesignSystem(command),
        catch: (cause) =>
          new ArtifactRepositoryFailure({cause, operation: "setDesignSystem"}),
      }),
    },
  });
}
