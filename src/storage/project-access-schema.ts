/** Add the access of a project. An older project is open. Every database uses it. */
export const projectAccessStatement =
  "ALTER TABLE projects ADD COLUMN access TEXT NOT NULL DEFAULT 'open' CHECK (access IN ('open', 'closed'))";

/** Build the tables of the list of people and of its changes. */
const projectPeopleTables = (projectReference: string, options: string) => [
  `CREATE TABLE IF NOT EXISTS project_people (
    installation_id TEXT NOT NULL,
    project_id TEXT NOT NULL,
    principal_id TEXT NOT NULL,
    added_by_principal_id TEXT NOT NULL,
    added_at TEXT NOT NULL,
    PRIMARY KEY (installation_id, project_id, principal_id),
    ${projectReference}
  )${options}`,
  `CREATE TABLE IF NOT EXISTS project_access_actions (
    id TEXT PRIMARY KEY,
    installation_id TEXT NOT NULL,
    project_id TEXT NOT NULL,
    action TEXT NOT NULL CHECK (action IN ('open', 'close', 'add_person', 'remove_person')),
    person_id TEXT,
    principal_id TEXT NOT NULL,
    authorized_by_principal_id TEXT,
    created_at TEXT NOT NULL,
    ${projectReference}
  )${options}`,
] as const;

/** The tables of SQLite and of Cloudflare D1. */
export const projectPeopleTableStatements = projectPeopleTables(
  "FOREIGN KEY (project_id) REFERENCES projects(id)",
  " STRICT",
);

/** The same tables in Postgres, which holds many installations. */
export const postgresProjectPeopleTableStatements = projectPeopleTables(
  "FOREIGN KEY (installation_id, project_id) REFERENCES projects(installation_id, id)",
  "",
);
