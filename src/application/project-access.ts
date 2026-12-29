import {Context, DateTime, Effect, Layer} from "effect";

import type {ApplicationClock} from "./application-clock.js";
import {
  type ProjectManagementFailure,
  ProjectManagementService,
  projectManagersOnly,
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
  mayManageProject,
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

/** Input for finding members that a person can add to a project. */
export interface FindMembersCommand extends ReadProjectCommand {
  readonly text: string;
}

/** The access of a project, and what the caller can do with it. */
export interface ProjectAccessSummary {
  readonly access: ProjectAccess;
  /** Whether the caller opens, closes, and archives it and removes people. */
  readonly manages: boolean;
  /** False for the default project, which is always open. */
  readonly mayClose: boolean;
  /** The public links, which stay open when the project closes. */
  readonly publicLinks: number;
}

/** One active member outside the list. The email tells equal names apart. */
export interface ProjectCandidate {
  readonly email: string;
  readonly memberId: string;
  readonly name: string;
}

/** The shortest text that a search for members accepts, in characters. */
export const minimumMemberSearchLength = 2;

/** The most members that one search returns. */
export const maximumMemberSearchResults = 10;

/** One person in the list of a project, with the name to show. */
export interface NamedProjectPerson {
  /** False for a deactivated member, who stays in the list but does not enter. */
  readonly active: boolean;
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
  /** Read the access, the public links, and the rights of the caller. */
  readonly describe: (
    command: ReadProjectCommand,
  ) => Effect.Effect<ProjectAccessSummary, ProjectAccessFailure>;
  /** Find active members outside the list, by a part of a name or an email. */
  readonly findMembers: (
    command: FindMembersCommand,
  ) => Effect.Effect<readonly ProjectCandidate[], ProjectAccessFailure>;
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

  const managesProject = Effect.fnUntraced(
    function*({principal}: ReadProjectCommand, project: ProjectRecord) {
      const entry = yield* storage.findEntry(project.id, principal.id);
      return mayManageProject(principal, project, entry?.listed ?? false);
    },
  );

  const requireManager = Effect.fnUntraced(
    function*(command: ReadProjectCommand, project: ProjectRecord) {
      if (yield* managesProject(command, project)) return;
      yield* Effect.fail(new AuthorizationDenied({message: projectManagersOnly}));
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
    const byId = new Map(members.map((member) => [member.id, member]));
    return people.flatMap(({addedAt, principalId}): NamedProjectPerson[] => {
      const member = byId.get(principalId);
      return member === undefined ? [] : [{
        active: member.status === memberStatuses.active,
        addedAt,
        memberId: principalId,
        name: member.displayName,
      }];
    });
  });

  const describe = Effect.fn("ProjectAccessService.describe")(
    function*(command: ReadProjectCommand) {
      const project = yield* projects.getProject(command);
      const [manages, publicLinks] = yield* Effect.all([
        managesProject(command, project),
        storage.countPublicLinks(project.id),
      ], {concurrency: 2});
      const summary: ProjectAccessSummary = {
        access: project.access,
        manages,
        mayClose: mayCloseProject(project.id),
        publicLinks,
      };
      return summary;
    },
  );

  const findMembers = Effect.fn("ProjectAccessService.findMembers")(
    function*(command: FindMembersCommand) {
      const project = yield* requirePerson(command);
      const text = searchable(command.text);
      if (Array.from(text).length < minimumMemberSearchLength) return [];
      const [people, members] = yield* Effect.all([
        storage.listPeople(project.id),
        listMembers,
      ], {concurrency: 2});
      const listed = new Set(people.map(({principalId}) => principalId));
      return members
        .filter(({displayName, email, id, status}) =>
          status === memberStatuses.active && !listed.has(id) &&
          (searchable(displayName).includes(text) || searchable(email).includes(text)))
        .map(({displayName, email, id}): ProjectCandidate =>
          ({email, memberId: id, name: displayName}))
        .toSorted((left, right) =>
          left.name.localeCompare(right.name) || left.email.localeCompare(right.email))
        .slice(0, maximumMemberSearchResults);
    },
  );

  const changeAccess = Effect.fn("ProjectAccessService.changeAccess")(
    function*(command: ChangeProjectAccessCommand) {
      const {access, principal, projectId} = command;
      const project = yield* requirePerson(command);
      yield* requireManager(command, project);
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
        yield* requireManager(command, project);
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
    describe,
    findMembers,
    listPeople,
    removePerson,
  });
}

/** Letter case, accents, and compatible forms of a character do not change a match. */
function searchable(text: string): string {
  return text.normalize("NFKD").replaceAll(/\p{M}/gu, "").toLowerCase().trim();
}
