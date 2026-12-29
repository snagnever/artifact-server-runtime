import {randomUUID} from "node:crypto";

import {z} from "zod";

import {projectAccessModes} from "../core/model.js";
import type {CreateProject} from "../core/ports.js";
import type {
  ProjectAccessRepository,
  ProjectChangeAuthor,
} from "../core/project-access.js";
import {type SqliteBatch, type SqliteStatement, statement} from "./sqlite-statement.js";

const {closed, open} = projectAccessModes;

/** Validates the access column of a project. */
export const projectAccessSchema = z.enum([open, closed]);

const entryRowSchema = z.object({
  access: projectAccessSchema,
  // SQLite and D1 return 0 or 1, and Postgres returns a boolean.
  listed: z.union([z.boolean(), z.number()]).transform(Boolean),
});

const personRowSchema = z.object({
  addedAt: z.string(),
  addedByPrincipalId: z.string(),
  principalId: z.string(),
});

const countRowSchema = z.object({publicLinks: z.number()});

type AccessAction = "add_person" | "close" | "open" | "remove_person";

interface AccessChange {
  readonly author: ProjectChangeAuthor;
  readonly installationId: string;
  readonly projectId: string;
}

/** Record a change of a project, if `condition` is true before the change. */
function recordAction(
  {author, installationId, projectId}: AccessChange,
  action: AccessAction,
  personId: string | null,
  condition: string,
  ...values: SqliteStatement["values"]
): SqliteStatement {
  return statement(
    `INSERT INTO project_access_actions (
       id, installation_id, project_id, action, person_id, principal_id,
       authorized_by_principal_id, created_at
     )
     SELECT CAST(? AS TEXT), project.installation_id, project.id,
       CAST(? AS TEXT), CAST(? AS TEXT), CAST(? AS TEXT), CAST(? AS TEXT),
       CAST(? AS TEXT)
     FROM projects AS project
     WHERE project.installation_id = ? AND project.id = ? AND ${condition}`,
    randomUUID(),
    action,
    personId,
    author.principalId,
    author.authorizedByPrincipalId,
    author.changedAt,
    installationId,
    projectId,
    ...values,
  );
}

const listsPerson = `EXISTS (
  SELECT 1 FROM project_people AS person
  WHERE person.installation_id = project.installation_id
    AND person.project_id = project.id AND person.principal_id = ?
)`;

/** Put a person in the list of a closed project, once. */
function addPersonStatements(
  change: AccessChange,
  personId: string,
): readonly SqliteStatement[] {
  const {author, installationId, projectId} = change;
  const isNew = `project.access = '${closed}' AND NOT ${listsPerson}`;
  return [
    recordAction(change, "add_person", personId, isNew, personId),
    statement(
      `INSERT INTO project_people (
         installation_id, project_id, principal_id, added_by_principal_id, added_at
       )
       SELECT project.installation_id, project.id, CAST(? AS TEXT),
         CAST(? AS TEXT), CAST(? AS TEXT)
       FROM projects AS project
       WHERE project.installation_id = ? AND project.id = ? AND ${isNew}
       ON CONFLICT (installation_id, project_id, principal_id) DO NOTHING`,
      personId,
      author.principalId,
      author.changedAt,
      installationId,
      projectId,
      personId,
    ),
  ];
}

/**
 * The statements that follow the insertion of a project. A new closed project
 * has its creator in the list from its first moment.
 */
export function newProjectAccessStatements(
  {
    access,
    authorizedByPrincipalId,
    createdAt,
    creatorPrincipalId,
    id,
    installationId,
  }: CreateProject,
): readonly SqliteStatement[] {
  if (access === open || creatorPrincipalId === null) return [];
  const change: AccessChange = {
    author: {
      authorizedByPrincipalId,
      changedAt: createdAt,
      principalId: creatorPrincipalId,
    },
    installationId,
    projectId: id,
  };
  return [
    recordAction(change, "close", null, "TRUE"),
    ...addPersonStatements(change, creatorPrincipalId),
  ];
}

/**
 * Remove the history of each closed project from Git: end its waiting copies,
 * and queue the deletion of its repositories. It runs before each claim of a
 * job, so a repository that a running job creates is also removed.
 */
export function closedProjectGitHistoryStatements(
  installationId: string,
  now: string,
): readonly SqliteStatement[] {
  const inClosedProject = (table: string) => `EXISTS (
    SELECT 1 FROM projects AS home
    WHERE home.installation_id = ${table}.installation_id
      AND home.id = ${table}.project_id AND home.access = '${closed}'
  )`;
  return [
    statement(
      `UPDATE git_history_jobs SET state = 'done', lease_expires_at = NULL,
         last_error = 'project_closed', updated_at = ?
       WHERE installation_id = ? AND kind = 'mirror-version'
         AND state = 'queued' AND ${inClosedProject("git_history_jobs")}`,
      now,
      installationId,
    ),
    statement(
      `INSERT INTO git_history_jobs (
         id, installation_id, project_id, artifact_id, version_id,
         kind, state, attempts, available_at, created_at, updated_at
       )
       SELECT 'ghj_closed_' || repository.artifact_id,
         repository.installation_id, repository.project_id,
         repository.artifact_id, NULL, 'delete-repository', 'queued', 0,
         CAST(? AS TEXT), CAST(? AS TEXT), CAST(? AS TEXT)
       FROM git_history_repositories AS repository
       WHERE repository.installation_id = ?
         AND repository.status = 'provisioned' AND ${inClosedProject("repository")}
       ON CONFLICT DO NOTHING`,
      now,
      now,
      now,
      installationId,
    ),
    statement(
      `UPDATE git_history_repositories SET status = 'deleting', updated_at = ?
       WHERE installation_id = ? AND status = 'provisioned'
         AND ${inClosedProject("git_history_repositories")}`,
      now,
      installationId,
    ),
  ];
}

/**
 * Store the access of projects. Each statement is valid in SQLite, in D1, and
 * in Postgres, so the three databases use this one repository.
 */
export function createProjectAccessRepository(
  batch: SqliteBatch,
  installationId: string,
): ProjectAccessRepository {
  /**
   * Change one project at a time. In Postgres, a second transaction waits here,
   * and its next statements read the result of the first one. Without it, two
   * equal changes at the same time record two actions.
   */
  const changeProject = (
    projectId: string,
    statements: readonly SqliteStatement[],
  ) => batch([
    statement(
      "UPDATE projects SET access = access WHERE installation_id = ? AND id = ?",
      installationId,
      projectId,
    ),
    ...statements,
  ]);

  return {
    addPerson: async ({author, personId, projectId}) => {
      const results = await changeProject(projectId, [
        ...addPersonStatements({author, installationId, projectId}, personId),
        statement(
          `SELECT 1 AS added FROM projects AS project
           WHERE project.installation_id = ? AND project.id = ?
             AND project.access = '${closed}' AND ${listsPerson}`,
          installationId,
          projectId,
          personId,
        ),
      ]);
      return results.at(-1)?.length === 1;
    },

    changeAccess: async ({access, author, people, projectId}) => {
      const change: AccessChange = {author, installationId, projectId};
      await changeProject(projectId, [
        // A repeated call changes nothing, so it records no action.
        recordAction(
          change,
          access === closed ? "close" : "open",
          null,
          "project.access <> ?",
          access,
        ),
        statement(
          "UPDATE projects SET access = ? WHERE installation_id = ? AND id = ?",
          access,
          installationId,
          projectId,
        ),
        ...(access === open ? [] : [
          ...people.flatMap((personId) => addPersonStatements(change, personId)),
          // The history of a closed project never leaves the server.
          statement(
            `UPDATE git_history_project_settings
             SET enabled = FALSE, updated_by_principal_id = ?, updated_at = ?
             WHERE installation_id = ? AND project_id = ? AND enabled = TRUE`,
            author.principalId,
            author.changedAt,
            installationId,
            projectId,
          ),
        ]),
      ]);
    },

    countPublicLinks: async (projectId) => {
      const [rows] = await batch([statement(
        `SELECT CAST(COUNT(*) AS INTEGER) AS "publicLinks"
         FROM artifacts AS artifact
         INNER JOIN projects AS project ON project.id = artifact.project_id
         WHERE project.installation_id = ? AND project.id = ?
           AND artifact.access_setting = 'public_link'
           AND artifact.deleted_at IS NULL`,
        installationId,
        projectId,
      )]);
      return countRowSchema.parse(rows?.[0]).publicLinks;
    },

    findEntry: async (projectId, principalId) => {
      const [rows] = await batch([statement(
        `SELECT project.access AS access, ${listsPerson} AS listed
         FROM projects AS project
         WHERE project.installation_id = ? AND project.id = ?`,
        principalId,
        installationId,
        projectId,
      )]);
      return entryRowSchema.nullable().parse(rows?.[0] ?? null);
    },

    listPeople: async (projectId) => {
      const [rows] = await batch([statement(
        `SELECT principal_id AS "principalId", added_at AS "addedAt",
           added_by_principal_id AS "addedByPrincipalId"
         FROM project_people
         WHERE installation_id = ? AND project_id = ?
         ORDER BY added_at, principal_id`,
        installationId,
        projectId,
      )]);
      return personRowSchema.array().parse(rows);
    },

    removePerson: async ({author, personId, projectId}) => {
      await changeProject(projectId, [
        recordAction(
          {author, installationId, projectId},
          "remove_person",
          personId,
          listsPerson,
          personId,
        ),
        statement(
          `DELETE FROM project_people
           WHERE installation_id = ? AND project_id = ? AND principal_id = ?`,
          installationId,
          projectId,
          personId,
        ),
      ]);
    },
  };
}
