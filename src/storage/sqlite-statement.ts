import type {RestrictedArtifactScope} from "../core/ports.js";
import {inEnterableProject, restrictedScopeParameters} from "./restricted-access-storage.js";

type SqliteValue = number | string | null;

/** One SQL statement with the values of its placeholders. */
export interface SqliteStatement {
  readonly sql: string;
  readonly values: readonly SqliteValue[];
}

/**
 * Run statements in one transaction and return the rows of each one.
 * `node:sqlite` and Cloudflare D1 both provide this.
 */
export type SqliteBatch = (
  statements: readonly SqliteStatement[],
) => Promise<readonly (readonly object[])[]>;

/** Build one statement from its SQL and its values. */
export const statement = (
  sql: string,
  ...values: readonly SqliteValue[]
): SqliteStatement => ({sql, values});

/**
 * Whether the alias `artifact` is live, readable, and in a project that the
 * reader enters. Uses the values of {@link readableArtifactParameters}.
 */
export const readableArtifact = `artifact.deleted_at IS NULL
  AND (artifact.restricted = 0 OR ? = 1 OR artifact.owner_principal_id = ?)
  AND ${inEnterableProject("artifact")}`;

/** Bind values for {@link readableArtifact}. */
export function readableArtifactParameters(
  scope: RestrictedArtifactScope,
): readonly SqliteValue[] {
  const parameters = restrictedScopeParameters(scope);
  return [...parameters, ...parameters];
}
