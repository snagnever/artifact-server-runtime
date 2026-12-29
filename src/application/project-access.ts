import {Context, DateTime, Effect, Layer} from "effect";

import type {ApplicationClock} from "./application-clock.js";
import {
  type ProjectManagementFailure,
  ProjectManagementService,
  type ReadProjectCommand,
} from "./project-management.js";
import {
  type ArtifactRepositoryFailure,
  AuthorizationDenied,
  IdentityNotFound,
  type IdentityRepositoryFailure,
  ProjectConflict,
} from "../core/errors.js";
import {isDirectHumanPrincipal, type Principal} from "../core/identity.js";
import {
  type InstallationMember,
  memberStatuses,
} from "../core/installation-identity.js";
import {
  type ProjectAccess,
  projectAccessModes,
  type ProjectRecord,
} from "../core/model.js";
import {
  mayCloseProject,
  mayManageProjectAccess,
  type ProjectAccessRepository,
  type ProjectChangeAuthor,
} from "../core/project-access.js";

/** Input for opening or closing one project. */
export interface ChangeProjectAccessCommand extends ReadProjectCommand {
  readonly access: ProjectAccess;
}

/** Input for adding one person to a project, or removing one. */
export interface ProjectPersonCommand extends ReadProjectCommand {
  readonly memberId: string;
}

/** One person in the list of a project, with the name to show. */
export interface NamedProjectPerson {
  readonly addedAt: string;
  readonly memberId: string;
  readonly name: string;
}

/** Persistence that the access of projects needs, as effects. */
export type ProjectAccessStorage = {
  readonly [Operation in keyof ProjectAccessRepository]: (
    ...input: Parameters<ProjectAccessRepository[Operation]>
  ) => Effect.Effect<
    Awaited<ReturnType<ProjectAccessRepository[Operation]>>,
    ArtifactRepositoryFailure
  >;
};

/** Dependencies used to construct the access operations of projects. */
export interface ProjectAccessDependencies {
  readonly clock: ApplicationClock;
  readonly findMember: (
    memberId: string,
  ) => Effect.Effect<InstallationMember | null, IdentityRepositoryFailure>;
  readonly listMembers: Effect.Effect<
    readonly InstallationMember[],
    IdentityRepositoryFailure
  >;
  readonly storage: ProjectAccessStorage;
}

/** Expected failures of the access operations of projects. */
export type ProjectAccessFailure =
  | IdentityNotFound
  | IdentityRepositoryFailure
  | ProjectManagementFailure;

interface ProjectAccessOperations {
  /** Add an active member to a closed project. A repeated call changes nothing. */
  readonly addPerson: (
    command: ProjectPersonCommand,
  ) => Effect.Effect<readonly NamedProjectPerson[], ProjectAccessFailure>;
  /** Open or close a project. */
  readonly changeAccess: (
    command: ChangeProjectAccessCommand,
  ) => Effect.Effect<ProjectRecord, ProjectAccessFailure>;
  /** Read the list. An open project keeps its list, which then has no effect. */
  readonly listPeople: (
    command: ReadProjectCommand,
  ) => Effect.Effect<readonly NamedProjectPerson[], ProjectAccessFailure>;
  /** Remove a person from the list, or leave the project. */
  readonly removePerson: (
    command: ProjectPersonCommand,
  ) => Effect.Effect<void, ProjectAccessFailure>;
}

/** Owns who enters each project (decision 0062). */
export class ProjectAccessService extends Context.Service<
  ProjectAccessService,
  ProjectAccessOperations
>()("artifact-server/application/ProjectAccessService") {
  /** Construct the access operations over deployment-neutral persistence. */
  static readonly layer = (
    dependencies: ProjectAccessDependencies,
  ): Layer.Layer<ProjectAccessService, never, ProjectManagementService> =>
    Layer.effect(
      ProjectAccessService,
      Effect.gen(function*() {
        return makeProjectAccessService(
          dependencies,
          yield* ProjectManagementService,
        );
      }),
    );
}

function makeProjectAccessService(
  {clock, findMember, listMembers, storage}: ProjectAccessDependencies,
  projects: ProjectManagementService["Service"],
): ProjectAccessOperations {
  /** Only a person with a login decides who enters. A key never does. */
  const requirePerson = Effect.fnUntraced(function*(command: ReadProjectCommand) {
    const project = yield* projects.getProject(command);
    if (!isDirectHumanPrincipal(command.principal)) {
      return yield* new AuthorizationDenied({
        message: "Only a person can change who enters a project.",
      });
    }
    return project;
  });

  const requireAccessManager = Effect.fnUntraced(
    function*({principal}: ReadProjectCommand, project: ProjectRecord) {
      const entry = yield* storage.findEntry(project.id, principal.id);
      if (mayManageProjectAccess(principal, project, entry?.listed ?? false)) return;
      yield* Effect.fail(new AuthorizationDenied({
        message:
          "Only the creator of the project, an administrator, or an owner can do this.",
      }));
    },
  );

  const authorNow = Effect.fnUntraced(function*(principal: Principal) {
    const author: ProjectChangeAuthor = {
      authorizedByPrincipalId: principal.authorizedByPrincipalId,
      changedAt: DateTime.formatIso(yield* clock.now),
      principalId: principal.id,
    };
    return author;
  });

  const namedPeople = Effect.fnUntraced(function*(projectId: string) {
    const [people, members] = yield* Effect.all([
      storage.listPeople(projectId),
      listMembers,
    ], {concurrency: 2});
    const names = new Map(members.map(({displayName, id}) => [id, displayName]));
    return people.flatMap(({addedAt, principalId}): NamedProjectPerson[] => {
      const name = names.get(principalId);
      return name === undefined ? [] : [{addedAt, memberId: principalId, name}];
    });
  });

  const changeAccess = Effect.fn("ProjectAccessService.changeAccess")(
    function*(command: ChangeProjectAccessCommand) {
      const {access, principal, projectId} = command;
      const project = yield* requirePerson(command);
      yield* requireAccessManager(command, project);
      if (project.access === access) return project;
      const people = new Set<string>();
      if (access === projectAccessModes.closed) {
        if (!mayCloseProject(projectId)) {
          return yield* new ProjectConflict({
            message: "The default project is always open.",
          });
        }
        people.add(principal.id);
        const creator = project.creatorPrincipalId === null
          ? null
          : yield* findMember(project.creatorPrincipalId);
        if (creator !== null) people.add(creator.id);
      }
      yield* storage.changeAccess({
        access,
        author: yield* authorNow(principal),
        people: [...people],
        projectId,
      });
      return {...project, access};
    },
  );

  const listPeople = Effect.fn("ProjectAccessService.listPeople")(
    function*(command: ReadProjectCommand) {
      const project = yield* projects.getProject(command);
      return yield* namedPeople(project.id);
    },
  );

  const addPerson = Effect.fn("ProjectAccessService.addPerson")(
    function*(command: ProjectPersonCommand) {
      const project = yield* requirePerson(command);
      const member = yield* findMember(command.memberId);
      if (member === null || member.status !== memberStatuses.active) {
        return yield* new IdentityNotFound({
          message: "The person must be an active member of this installation.",
        });
      }
      const added = yield* storage.addPerson({
        author: yield* authorNow(command.principal),
        personId: member.id,
        projectId: project.id,
      });
      if (!added) {
        return yield* new ProjectConflict({
          message: "The project is open, so each member already enters it.",
        });
      }
      return yield* namedPeople(project.id);
    },
  );

  const removePerson = Effect.fn("ProjectAccessService.removePerson")(
    function*(command: ProjectPersonCommand) {
      const project = yield* requirePerson(command);
      if (command.memberId !== command.principal.id) {
        yield* requireAccessManager(command, project);
      }
      yield* storage.removePerson({
        author: yield* authorNow(command.principal),
        personId: command.memberId,
        projectId: project.id,
      });
    },
  );

  return ProjectAccessService.of({
    addPerson,
    changeAccess,
    listPeople,
    removePerson,
  });
}
