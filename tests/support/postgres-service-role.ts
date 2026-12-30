import {randomUUID} from "node:crypto";

import {Effect, Redacted} from "effect";
import {SqlClient} from "effect/unstable/sql/SqlClient";

import {PostgresDatabase} from "../../src/storage/postgres-database.js";
import {grantServiceRole} from "../../src/storage/postgres-row-security.js";

const roles = new Map<string, Promise<string>>();

/**
 * Get the address of one database for a role that Postgres limits to the rows
 * of one installation. Each call gives the role the tables of the last
 * migration. The test server keeps the role until its container ends.
 */
export function limitedDatabaseUrl(ownerUrl: string): Promise<string> {
  const before = roles.get(ownerUrl);
  const next = grantTo(ownerUrl, before);
  roles.set(ownerUrl, next);
  return next;
}

/**
 * Get the address that a server of the tests uses. The suite runs one time
 * with the owner of the tables, as most standalone installations do, and one
 * time with a limited role.
 */
export function serverDatabaseUrl(ownerUrl: string): Promise<string> {
  return process.env["ARTIFACT_SERVER_TEST_DATABASE_ROLE"] === "limited"
    ? limitedDatabaseUrl(ownerUrl)
    : Promise.resolve(ownerUrl);
}

async function grantTo(
  ownerUrl: string,
  before: Promise<string> | undefined,
): Promise<string> {
  const known = await before;
  const url = new URL(known ?? ownerUrl);
  if (known === undefined) {
    url.username = `service_${randomUUID().replaceAll("-", "")}`;
    url.password = randomUUID();
  }
  const database = await PostgresDatabase.inspect({
    maxConnections: 1,
    url: Redacted.make(ownerUrl),
  });
  try {
    await database.run(Effect.gen(function*() {
      const sql = yield* SqlClient;
      if (known === undefined) {
        yield* sql.unsafe(`CREATE ROLE ${url.username} LOGIN PASSWORD '${url.password}'`);
      }
      yield* grantServiceRole(url.username);
    }));
  } finally {
    await database.close();
  }
  return url.href;
}
