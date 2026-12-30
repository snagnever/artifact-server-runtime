import {createHash} from "node:crypto";

import {Context, DateTime, Effect, Layer} from "effect";

import type {ThemeMode} from "../core/app-theme-colors.js";
import {
  type AppearanceRepository,
  type AppLogo,
  type ChosenAppearance,
  readLogo,
  type SetAppearance,
} from "../core/appearance.js";
import {
  type ArtifactRepositoryFailure,
  type AuthorizationDenied,
  FileNotFound,
  InvalidLogo,
} from "../core/errors.js";
import type {Principal} from "../core/identity.js";
import type {ApplicationClock} from "./application-clock.js";
import {type AuthorizationOperations, AuthorizationService} from "./authorization.js";

/** Persistence required by the appearance, as effects. */
export type AppearanceStorage = {
  readonly [Operation in keyof AppearanceRepository]: (
    ...input: Parameters<AppearanceRepository[Operation]>
  ) => Effect.Effect<
    Awaited<ReturnType<AppearanceRepository[Operation]>>,
    ArtifactRepositoryFailure
  >;
};

/** Dependencies used to construct the operations of the appearance. */
export interface AppearanceDependencies {
  readonly clock: ApplicationClock;
  readonly storage: AppearanceStorage;
}

interface AppearanceOperations {
  /** Read the choice. It is no secret, so also the sign-in screen gets it. */
  readonly find: () => Effect.Effect<ChosenAppearance, ArtifactRepositoryFailure>;
  /** Read the logo of one mode. It is no secret. */
  readonly findLogo: (
    mode: ThemeMode,
  ) => Effect.Effect<AppLogo, ArtifactRepositoryFailure | FileNotFound>;
  /** Choose the theme, the brand color, or both, for each person of the installation. */
  readonly set: (
    principal: Principal,
    change: Pick<SetAppearance, "color" | "theme">,
  ) => Effect.Effect<ChosenAppearance, ArtifactRepositoryFailure | AuthorizationDenied>;
  /** Replace the logo of one mode. Null removes it. */
  readonly setLogo: (
    principal: Principal,
    mode: ThemeMode,
    image: Uint8Array | null,
  ) => Effect.Effect<
    ChosenAppearance,
    ArtifactRepositoryFailure | AuthorizationDenied | InvalidLogo
  >;
}

/** Keeps how the screens of one installation, or one workspace, look. */
export class AppearanceService extends Context.Service<
  AppearanceService,
  AppearanceOperations
>()("artifact-server/application/AppearanceService") {
  /** Construct the operations over deployment-neutral persistence. */
  static readonly layer = (
    dependencies: AppearanceDependencies,
  ): Layer.Layer<AppearanceService, never, AuthorizationService> =>
    Layer.effect(
      AppearanceService,
      Effect.gen(function*() {
        return makeAppearanceService(dependencies, yield* AuthorizationService);
      }),
    );
}

function makeAppearanceService(
  {clock, storage}: AppearanceDependencies,
  authorization: AuthorizationOperations,
): AppearanceOperations {
  const findLogo = Effect.fn("AppearanceService.findLogo")(
    function*(mode: ThemeMode) {
      const logo = yield* storage.findAppearanceLogo(mode);
      if (logo === null) {
        return yield* new FileNotFound({message: "There is no logo for this mode."});
      }
      return logo;
    },
  );

  const set = Effect.fn("AppearanceService.set")(
    function*(principal: Principal, change: Pick<SetAppearance, "color" | "theme">) {
      yield* authorization.requireInstallationAdministration(principal);
      yield* storage.setAppearance({
        ...change,
        changedAt: DateTime.formatIso(yield* clock.now),
        principalId: principal.id,
      });
      return yield* storage.findAppearance();
    },
  );

  const setLogo = Effect.fn("AppearanceService.setLogo")(
    function*(principal: Principal, mode: ThemeMode, image: Uint8Array | null) {
      yield* authorization.requireInstallationAdministration(principal);
      const reading = image === null ? {logo: null} : readLogo(image);
      if ("problem" in reading) {
        return yield* new InvalidLogo({message: reading.problem});
      }
      const {logo} = reading;
      yield* storage.setAppearanceLogo({
        changedAt: DateTime.formatIso(yield* clock.now),
        logo: logo === null ? null : {...logo, version: logoVersion(logo.bytes)},
        mode,
        principalId: principal.id,
      });
      return yield* storage.findAppearance();
    },
  );

  return AppearanceService.of({find: storage.findAppearance, findLogo, set, setLogo});
}

/** The same image always has the same version, so a browser can keep it. */
function logoVersion(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex").slice(0, 16);
}
