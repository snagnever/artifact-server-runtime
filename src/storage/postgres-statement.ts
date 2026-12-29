import {Effect} from "effect";
import {SqlClient} from "effect/unstable/sql/SqlClient";
import type {Fragment} from "effect/unstable/sql/Statement";

import {projectAccessModes} from "../core/model.js";
import type {RestrictedArtifactScope} from "../core/ports.js";
import {restrictedScopeParameters} from "./restricted-access-storage.js";
import type {SqliteStatement} from "./sqlite-statement.js";

/**
 * Run statements that are valid in each database, in order. The caller opens
 * the transaction.
 */
export const runStatements = Effect.fn("runStatements")(function*(
  statements: readonly SqliteStatement[],
) {
  const sql = yield* SqlClient;
  return yield* Effect.forEach(statements, ({sql: text, values}) => {
    let position = 0;
    return sql.unsafe<object>(
      text.replaceAll("?", () => `$${position += 1}`),
      [...values],
    );
  });
});

/** Whether a reader may enter the project of the row of this alias. */
export function inEnterableProjectFragment(
  sql: SqlClient,
  row: string,
  scope: RestrictedArtifactScope,
): Fragment {
  const [readsAll, principalId] = restrictedScopeParameters(scope);
  return sql`EXISTS (
    SELECT 1 FROM projects AS home
    WHERE home.installation_id = ${sql.literal(row)}.installation_id
      AND home.id = ${sql.literal(row)}.project_id
      AND (
        home.access = ${projectAccessModes.open} OR ${readsAll}::int = 1
        OR EXISTS (
          SELECT 1 FROM project_people AS person
          WHERE person.installation_id = home.installation_id
            AND person.project_id = home.id
            AND person.principal_id = ${principalId}::text
        )
      )
  )`;
}
