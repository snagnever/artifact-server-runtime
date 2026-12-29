import type {ContentHolder} from "./artifact-visibility.js";
import {
  administersInstallation,
  isDirectHumanPrincipal,
  isHumanAdministrator,
  type MembershipRole,
  type Principal,
  type PrincipalKind,
  principalKinds,
} from "./identity.js";
import {memberStatuses} from "./installation-identity.js";
import {defaultProjectId, projectAccessModes, type ProjectAccess, type ProjectRecord} from "./model.js";

/**
 * The access rule of a closed project (decision 0062).
 *
 * Each caller enters an open project. A closed project exists only for the
 * people in its list, through their own logins and keys, and for administrators
 * and owners who act directly. These functions are the only place the rule is
 * written down in code. Storage applies the same rule to lists with
 * `enterableProject` and `readableArtifact`.
 */
export interface ProjectEntry {
  readonly access: ProjectAccess;
  /** Whether the list of the project names the person. */
  readonly listed: boolean;
}

/** Report whether a principal may enter a project. */
export function mayEnterProject(
  principal: Principal,
  entry: ProjectEntry,
): boolean {
  return isHumanAdministrator(principal) || keyMayEnterProject(principal.kind, entry);
}

/**
 * Report whether a key may enter a project. The key of an administrator does
 * not have the access of that administrator.
 */
export function keyMayEnterProject(
  kind: PrincipalKind,
  {access, listed}: ProjectEntry,
): boolean {
  // A key of a person carries the ID of that person. A service key, and the
  // installation token, have no person, so no list names them.
  return access === projectAccessModes.open ||
    (kind === principalKinds.human && listed);
}

/**
 * Report whether the holder of an issued session, lease, or upload grant may
 * still enter a project.
 */
export function holderMayEnterProject(
  {membership}: ContentHolder,
  {access, listed}: ProjectEntry,
): boolean {
  if (access === projectAccessModes.open) return true;
  return membership?.status === memberStatuses.active &&
    memberMayEnterProject(membership.role, {access, listed});
}

/** Report whether an active member may enter a project with a login. */
export function memberMayEnterProject(
  role: MembershipRole,
  {access, listed}: ProjectEntry,
): boolean {
  return access === projectAccessModes.open || listed || administersInstallation(role);
}

/**
 * Report whether a person may open, close, archive, and unarchive a project and
 * remove other people. A creator who left a closed project has no right on it,
 * and a key never manages who enters.
 */
export function mayManageProject(
  principal: Principal,
  project: Pick<ProjectRecord, "access" | "creatorPrincipalId">,
  listed: boolean,
): boolean {
  if (isHumanAdministrator(principal)) return true;
  return isDirectHumanPrincipal(principal) &&
    project.creatorPrincipalId === principal.id &&
    (project.access === projectAccessModes.open || listed);
}

/** The default project stays open, so that each member always has one project. */
export function mayCloseProject(projectId: string): boolean {
  return projectId !== defaultProjectId;
}

/** One person in the list of a project. */
export interface ProjectPerson {
  readonly addedAt: string;
  readonly addedByPrincipalId: string;
  readonly principalId: string;
}

/** The person who changes the access or the list of a project, and the time. */
export interface ProjectChangeAuthor {
  readonly authorizedByPrincipalId: string | null;
  readonly changedAt: string;
  readonly principalId: string;
}

/** Values used to open or close one project. */
export interface ChangeProjectAccess {
  readonly access: ProjectAccess;
  readonly author: ProjectChangeAuthor;
  /** The people that a closed project must have in its list. */
  readonly people: readonly string[];
  readonly projectId: string;
}

/** Values used to change the list of one project. */
export interface ChangeProjectPerson {
  readonly author: ProjectChangeAuthor;
  readonly personId: string;
  readonly projectId: string;
}

/** Stores who may enter each project, with one action for each change. */
export interface ProjectAccessRepository {
  /** False when the project is not closed. An open project needs no list. */
  readonly addPerson: (command: ChangeProjectPerson) => Promise<boolean>;
  readonly changeAccess: (command: ChangeProjectAccess) => Promise<void>;
  /** Count the artifacts that a public link opens, also for a visitor. */
  readonly countPublicLinks: (projectId: string) => Promise<number>;
  /** Null when the project does not exist. A null principal reads the access. */
  readonly findEntry: (
    projectId: string,
    principalId: string | null,
  ) => Promise<ProjectEntry | null>;
  readonly listPeople: (projectId: string) => Promise<readonly ProjectPerson[]>;
  readonly removePerson: (command: ChangeProjectPerson) => Promise<void>;
}
