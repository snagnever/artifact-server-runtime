import {accessSettings, type AccessSetting, projectAccessModes} from "../core/model.js";
import type {RestrictedArtifactScope} from "../core/ports.js";

/** The stored pair behind one API access setting. */
export interface StoredAccessSetting {
  /** The value kept in the `access_setting` column and its CHECK constraint. */
  readonly accessSetting: "account_required" | "public_link";
  /** Whether the artifact is limited to its owner and administrators. */
  readonly restricted: boolean;
}

/**
 * Split an API access setting into the stored column pair.
 *
 * `restricted` is kept as a flag beside `access_setting` rather than a third
 * CHECK value, so SQLite and D1 need no rebuild of the `artifacts` table.
 */
export function storedAccessSetting(setting: AccessSetting): StoredAccessSetting {
  return setting === accessSettings.restricted
    ? {accessSetting: accessSettings.accountRequired, restricted: true}
    : {accessSetting: setting, restricted: false};
}

/** SQL that reads the stored pair back as one API access setting. */
export function accessSettingSql(
  alias = "",
  dialect: "postgres" | "sqlite" = "sqlite",
): string {
  const prefix = alias === "" ? "" : `${alias}.`;
  // Postgres stores a real boolean; SQLite and D1 store 0 or 1.
  const flag = dialect === "postgres"
    ? `${prefix}restricted`
    : `${prefix}restricted = 1`;
  return `CASE WHEN ${flag} THEN '${accessSettings.restricted}' ELSE ${prefix}access_setting END`;
}

/** Bind values for `(restricted = 0 OR ? = 1 OR owner_principal_id = ?)`. */
export function restrictedScopeParameters(
  scope: RestrictedArtifactScope,
): readonly [number, string | null] {
  if (scope.kind === "all") return [1, null];
  if (scope.kind === "owned") return [0, scope.principalId];
  return [0, null];
}

/**
 * Whether a reader may enter the project of this alias. The placeholders take
 * the values of {@link restrictedScopeParameters}: the same scope selects the
 * restricted artifacts and the closed projects of a reader.
 */
export function enterableProject(
  project: string,
  readsAll = "?",
  principalId = "?",
): string {
  return `(${project}.access = '${projectAccessModes.open}' OR ${readsAll} = 1
    OR EXISTS (
      SELECT 1 FROM project_people AS person
      WHERE person.installation_id = ${project}.installation_id
        AND person.project_id = ${project}.id
        AND person.principal_id = ${principalId}
    ))`;
}

type Dialect = "postgres" | "sqlite";

/** Whether the project of the row of this alias meets a condition on `home`. */
function inProject(row: string, dialect: Dialect, condition: string): string {
  // The artifacts of SQLite and D1 have no installation column.
  const installation = dialect === "postgres"
    ? `AND home.installation_id = ${row}.installation_id`
    : "";
  return `EXISTS (
    SELECT 1 FROM projects AS home
    WHERE home.id = ${row}.project_id ${installation} AND ${condition}
  )`;
}

/** Whether a reader may enter the project of the row of this alias. */
export function inEnterableProject(
  row: string,
  dialect: Dialect = "sqlite",
  readsAll = "?",
  principalId = "?",
): string {
  return inProject(row, dialect, enterableProject("home", readsAll, principalId));
}

/** Whether the project of the row of this alias is open. */
export function inOpenProject(row: string, dialect: Dialect = "sqlite"): string {
  return inProject(row, dialect, `home.access = '${projectAccessModes.open}'`);
}

/** Bind values for `(? IS NULL OR pinned = ?)`. */
export function pinnedFilterParameters(
  pinned: boolean | null,
): readonly [number | null, number | null] {
  const flag = pinned === null ? null : Number(pinned);
  return [flag, flag];
}
