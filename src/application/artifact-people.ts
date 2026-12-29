import {Context, Effect, Layer} from "effect";

import {
  ArtifactCapabilityService,
  type CapabilityCommand,
  type CapabilityFailure,
} from "./artifact-capability.js";
import {ArtifactVisibilityService} from "./artifact-visibility.js";
import {
  type ArtifactRepositoryFailure,
  AuthorizationDenied,
  type IdentityRepositoryFailure,
  InvalidCapabilityRequest,
} from "../core/errors.js";
import {isInteractiveSessionPrincipal} from "../core/identity.js";
import {
  type InstallationMember,
  memberStatuses,
} from "../core/installation-identity.js";
import type {AcceptedVisitor} from "../core/ports.js";

/** The shortest text that a search for people accepts, in characters. */
export const minimumPeopleSearchLength = 2;

/** The longest text that a search for people accepts, in characters. */
export const maximumPeopleSearchLength = 200;

/** The most people that one search returns. */
export const maximumPeopleSearchResults = 20;

/** The most visitor IDs that one request can name. */
export const maximumPeopleIds = 100;

/** What a page or an agent can learn about another person. */
export interface ArtifactPerson {
  readonly name: string;
  readonly visitorId: string;
}

/** What a page can learn about the person who uses it. */
export interface ArtifactSelf {
  /** Absent unless the person accepted the separate email question. */
  readonly email?: string;
  readonly name: string;
  readonly role: "manager" | "member";
  readonly visitorId: string;
}

/** Selects people by a part of their name. */
export interface FindPeopleCommand extends CapabilityCommand {
  readonly text: string;
}

/** Selects people by their visitor IDs. */
export interface GetPeopleCommand extends CapabilityCommand {
  readonly visitorIds: readonly string[];
}

/** Persistence that the names of people need. */
export interface ArtifactPeopleDependencies {
  readonly findMember: (
    memberId: string,
  ) => Effect.Effect<InstallationMember | null, IdentityRepositoryFailure>;
  readonly listAcceptedVisitors: (
    artifactId: string,
    declarationHash: string,
  ) => Effect.Effect<readonly AcceptedVisitor[], ArtifactRepositoryFailure>;
  readonly listMembers: Effect.Effect<
    readonly InstallationMember[],
    IdentityRepositoryFailure
  >;
}

/** Expected failures of the profile capability. */
export type ArtifactPeopleFailure =
  | CapabilityFailure
  | IdentityRepositoryFailure
  | InvalidCapabilityRequest;

interface ArtifactPeopleOperations {
  /** Find people who accepted the current declaration by their name. */
  readonly find: (
    command: FindPeopleCommand,
  ) => Effect.Effect<readonly ArtifactPerson[], ArtifactPeopleFailure>;
  /** Name the visitors who accepted the current declaration. Omits the others. */
  readonly get: (
    command: GetPeopleCommand,
  ) => Effect.Effect<readonly ArtifactPerson[], ArtifactPeopleFailure>;
  /** Describe the person in the browser session. */
  readonly me: (
    command: CapabilityCommand,
  ) => Effect.Effect<ArtifactSelf, ArtifactPeopleFailure>;
}

/** Gives the names that the profile capability of an artifact allows. */
export class ArtifactPeopleService extends Context.Service<
  ArtifactPeopleService,
  ArtifactPeopleOperations
>()("artifact-server/application/ArtifactPeopleService") {
  static readonly layer = (
    dependencies: ArtifactPeopleDependencies,
  ): Layer.Layer<
    ArtifactPeopleService,
    never,
    ArtifactCapabilityService | ArtifactVisibilityService
  > =>
    Layer.effect(
      ArtifactPeopleService,
      Effect.gen(function*() {
        const {requireCapability} = yield* ArtifactCapabilityService;
        const visibility = yield* ArtifactVisibilityService;

        const listPeople = Effect.fnUntraced(function*(command: CapabilityCommand) {
          const {artifact, declarationHash} = yield* requireCapability(
            command,
            "profile",
          );
          const [visitors, members, entersProject] = yield* Effect.all([
            dependencies.listAcceptedVisitors(artifact.id, declarationHash),
            dependencies.listMembers,
            visibility.projectVisitors(artifact.projectId),
          ], {concurrency: "unbounded"});
          const names = new Map(members
            .filter((member) =>
              member.status === memberStatuses.active && entersProject(member))
            .map(({displayName, id}) => [id, displayName]));
          return visitors.flatMap(({principalId, visitorId}): ArtifactPerson[] => {
            const name = names.get(principalId);
            return name === undefined ? [] : [{name, visitorId}];
          });
        });

        const find = Effect.fn("ArtifactPeopleService.find")(
          function*(command: FindPeopleCommand) {
            const text = searchable(command.text);
            const {length} = Array.from(text);
            if (
              length < minimumPeopleSearchLength ||
              length > maximumPeopleSearchLength
            ) {
              return yield* new InvalidCapabilityRequest({
                message:
                  `A search for people needs ${minimumPeopleSearchLength} to ${maximumPeopleSearchLength} characters.`,
              });
            }
            return (yield* listPeople(command))
              .filter(({name}) => searchable(name).includes(text))
              .toSorted(byName)
              .slice(0, maximumPeopleSearchResults);
          },
        );

        const get = Effect.fn("ArtifactPeopleService.get")(
          function*(command: GetPeopleCommand) {
            if (command.visitorIds.length > maximumPeopleIds) {
              return yield* new InvalidCapabilityRequest({
                message: `A request can name at most ${maximumPeopleIds} visitors.`,
              });
            }
            const requested = new Set(command.visitorIds);
            return (yield* listPeople(command))
              .filter(({visitorId}) => requested.has(visitorId))
              .toSorted(byName);
          },
        );

        const me = Effect.fn("ArtifactPeopleService.me")(
          function*(command: CapabilityCommand) {
            const {emailGranted, manager, settings, visitorId} =
              yield* requireCapability(command, "profile");
            const {principal} = command;
            const member = isInteractiveSessionPrincipal(principal)
              ? yield* dependencies.findMember(principal.id)
              : null;
            if (member === null || visitorId === null) {
              return yield* new AuthorizationDenied({
                message: "Only a person in a browser session has a profile.",
              });
            }
            const self: ArtifactSelf = {
              name: member.displayName,
              role: manager ? "manager" : "member",
              visitorId,
            };
            return settings.email && emailGranted
              ? {...self, email: member.email}
              : self;
          },
        );

        return ArtifactPeopleService.of({find, get, me});
      }),
    );
}

/** Letter case and compatible forms of a character do not change a match. */
function searchable(text: string): string {
  return text.normalize("NFKC").toLowerCase().trim();
}

function byName(left: ArtifactPerson, right: ArtifactPerson): number {
  if (left.name !== right.name) return left.name < right.name ? -1 : 1;
  return left.visitorId < right.visitorId ? -1 : 1;
}
